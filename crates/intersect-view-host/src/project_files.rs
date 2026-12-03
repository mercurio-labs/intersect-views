//! What a project folder contains, decided once for every client.
//!
//! A client lists a folder and asks; the answer says which files belong to the
//! project, what kind each is and the name the host knows it by. Nothing here
//! reads a file. A language adds its own kinds as data in [`FileRules`].
use serde::{Deserialize, Serialize};

/// How a path is recognised. Matching ignores ASCII case, as file systems
/// that clients run on often do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "match", content = "value")]
pub enum Pattern {
    /// The last dot-separated part of the file name, without the dot.
    Extension(String),
    /// The end of the file name, in any folder.
    Suffix(String),
    /// The whole file name, in any folder.
    Name(String),
    /// The whole path: a file directly in the project folder.
    RootName(String),
}

impl Pattern {
    fn matches(&self, path: &str) -> bool {
        let name = path.rsplit('/').next().unwrap_or(path);
        let ends = |text: &str, end: &str| {
            text.len() >= end.len()
                && text.is_char_boundary(text.len() - end.len())
                && text[text.len() - end.len()..].eq_ignore_ascii_case(end)
        };
        match self {
            Pattern::Extension(extension) => name
                .rsplit_once('.')
                .is_some_and(|(_, found)| found.eq_ignore_ascii_case(extension)),
            Pattern::Suffix(suffix) => ends(name, suffix),
            Pattern::Name(whole) => name.eq_ignore_ascii_case(whole),
            Pattern::RootName(whole) => path.eq_ignore_ascii_case(whole),
        }
    }
}

/// Which budget a kind of file counts against.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Budget {
    /// Model text the language parses.
    Source,
    /// A dependency archive.
    Archive,
    /// Any other project file, limited one file at a time.
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRule {
    pub kind: String,
    pub pattern: Pattern,
    pub budget: Budget,
}

impl FileRule {
    pub fn new(kind: &str, pattern: Pattern, budget: Budget) -> Self {
        Self {
            kind: kind.into(),
            pattern,
            budget,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    /// Files and folders a client may list before it stops.
    pub entries: usize,
    pub sources: usize,
    pub source_bytes: u64,
    pub archives: usize,
    pub archive_bytes: u64,
    /// The size of any single file that is neither a source nor an archive.
    pub other_file_bytes: u64,
}

/// The limits every host applies to a project.
pub const LIMITS: Limits = Limits {
    entries: 4096,
    sources: 256,
    source_bytes: 8 * 1024 * 1024,
    archives: 64,
    archive_bytes: 8 * 1024 * 1024,
    other_file_bytes: 8 * 1024 * 1024,
};

/// Folders that are never part of a project, at any depth.
pub const IGNORED_FOLDERS: &[&str] = &[
    ".git",
    ".idea",
    ".codex",
    ".agents",
    ".venv",
    ".worktrees",
    "__pycache__",
    "node_modules",
    "target",
    "dist",
];

/// The files every language's project may hold beside its sources.
pub fn shared_rules() -> Vec<FileRule> {
    vec![
        FileRule::new(
            "viewState",
            Pattern::RootName(".views.json".into()),
            Budget::Other,
        ),
        FileRule::new(
            "palette",
            Pattern::Suffix(".palette.json".into()),
            Budget::Other,
        ),
    ]
}

/// One language's answer to "what is a project": data, not code.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRules {
    pub rules: Vec<FileRule>,
    pub ignored_folders: Vec<&'static str>,
    pub limits: Limits,
}

impl FileRules {
    /// Sources by extension, then the shared kinds, then the language's own.
    /// The first rule that matches a path decides its kind.
    pub fn new<E: AsRef<str>>(source_extensions: &[E], language: Vec<FileRule>) -> Self {
        let sources = source_extensions.iter().map(|extension| {
            FileRule::new(
                "source",
                Pattern::Extension(extension.as_ref().trim_start_matches('.').into()),
                Budget::Source,
            )
        });
        Self {
            rules: sources.chain(language).chain(shared_rules()).collect(),
            ignored_folders: IGNORED_FOLDERS.to_vec(),
            limits: LIMITS,
        }
    }
}

/// One file or folder as the client found it. `path` is relative to the
/// project folder with `/` between segments.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    pub path: String,
    /// The file's size, when the client knows it. Sizes are only checked when given.
    #[serde(default)]
    pub bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    pub path: String,
    /// The name the host knows the file by. An element's durable key covers it.
    pub uri: String,
    pub kind: String,
}

/// The answer: the project's files in path order, and the rules that chose them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFiles {
    pub files: Vec<ProjectFile>,
    pub ignored_folders: Vec<&'static str>,
    pub limits: Limits,
    pub rules: Vec<FileRule>,
}

/// The name of a project file: `file:///workspace/` and the path below the
/// folder, each segment encoded as JavaScript's `encodeURIComponent` does.
pub fn workspace_uri(path: &str) -> String {
    let mut uri = String::from("file:///workspace");
    for segment in path.split('/') {
        uri.push('/');
        for byte in segment.bytes() {
            if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
                uri.push(byte as char);
            } else {
                uri.push_str(&format!("%{byte:02X}"));
            }
        }
    }
    uri
}

fn check_path(path: &str) -> Result<(), String> {
    let bad = path.is_empty()
        || path.starts_with('/')
        || path.contains('\\')
        || path
            .split('/')
            .any(|segment| segment.is_empty() || segment == "." || segment == "..");
    if bad {
        return Err(format!(
            "Project path must be relative with '/' between names: {path}"
        ));
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    entries: Vec<Entry>,
}

/// The answer to a `workspace/files` request under the given rules.
pub fn answer(rules: &FileRules, params: &serde_json::Value) -> Result<serde_json::Value, String> {
    let request: Request = serde_json::from_value(params.clone())
        .map_err(|error| format!("Invalid project listing: {error}"))?;
    serde_json::to_value(project_files(rules, &request.entries)?).map_err(|e| e.to_string())
}

/// Decide what a listed folder holds. A listing over a limit is refused whole,
/// with the same wording whichever client asked.
pub fn project_files(rules: &FileRules, entries: &[Entry]) -> Result<ProjectFiles, String> {
    let limits = rules.limits;
    if entries.len() > limits.entries {
        return Err(format!("Project exceeds {} folder entries", limits.entries));
    }
    let mut files = Vec::new();
    let (mut sources, mut archives) = (0usize, 0usize);
    let (mut source_bytes, mut archive_bytes) = (0u64, 0u64);
    for entry in entries {
        check_path(&entry.path)?;
        let mut segments: Vec<&str> = entry.path.split('/').collect();
        segments.pop();
        if segments
            .iter()
            .any(|folder| rules.ignored_folders.contains(folder))
        {
            continue;
        }
        let Some(rule) = rules
            .rules
            .iter()
            .find(|rule| rule.pattern.matches(&entry.path))
        else {
            continue;
        };
        let bytes = entry.bytes.unwrap_or(0);
        match rule.budget {
            Budget::Source => {
                sources += 1;
                source_bytes = source_bytes.saturating_add(bytes);
            }
            Budget::Archive => {
                archives += 1;
                archive_bytes = archive_bytes.saturating_add(bytes);
            }
            Budget::Other if bytes > limits.other_file_bytes => {
                return Err(format!("Project file is too large: {}", entry.path));
            }
            Budget::Other => {}
        }
        files.push(ProjectFile {
            uri: workspace_uri(&entry.path),
            path: entry.path.clone(),
            kind: rule.kind.clone(),
        });
    }
    if sources > limits.sources || source_bytes > limits.source_bytes {
        return Err(format!(
            "Project exceeds {} sources or {} MiB of model text",
            limits.sources,
            limits.source_bytes / (1024 * 1024)
        ));
    }
    if archives > limits.archives || archive_bytes > limits.archive_bytes {
        return Err(format!(
            "Project exceeds {} dependency archives or {} MiB of archives",
            limits.archives,
            limits.archive_bytes / (1024 * 1024)
        ));
    }
    files.sort_by(|left, right| left.path.cmp(&right.path));
    if let Some(pair) = files.windows(2).find(|pair| pair[0].uri == pair[1].uri) {
        return Err(format!("Project lists a file twice: {}", pair[0].path));
    }
    Ok(ProjectFiles {
        files,
        ignored_folders: rules.ignored_folders.clone(),
        limits,
        rules: rules.rules.clone(),
    })
}
