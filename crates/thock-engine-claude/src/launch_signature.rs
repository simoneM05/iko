//! Launch signature shared by the stream-json engines: equal signatures mean a
//! parked process was started exactly as a new one would be.

use std::path::{Path, PathBuf};

pub(crate) fn read_signature_config(path: &std::path::Path) -> std::io::Result<Vec<u8>> {
    use std::io::{Error, ErrorKind, Read};

    const MAX_CONFIG_BYTES: u64 = 4 * 1024 * 1024;
    let metadata = std::fs::metadata(path)?;
    if !metadata.is_file() || metadata.len() > MAX_CONFIG_BYTES {
        return Err(Error::new(ErrorKind::InvalidData, "unsupported configuration file"));
    }

    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // A workspace can replace a regular file with a FIFO after metadata().
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = options.open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() > MAX_CONFIG_BYTES {
        return Err(Error::new(ErrorKind::InvalidData, "unsupported configuration file"));
    }
    let mut bytes = Vec::new();
    file.take(MAX_CONFIG_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_CONFIG_BYTES {
        return Err(Error::new(ErrorKind::InvalidData, "configuration file exceeds size limit"));
    }
    Ok(bytes)
}

/// Compare launch settings without keeping credentials or temporary paths in
/// the pool. `configs` are the CLI's own files, read at its startup; `extra`
/// is anything else it loads then. `None`: a file cannot be read safely, so
/// equality cannot be claimed.
pub(crate) fn compute(
    command: &tokio::process::Command,
    files: &[PathBuf],
    resume_flag: &str,
    configs: &[PathBuf],
    extra: &[Vec<u8>],
) -> Option<[u8; 32]> {
    use sha2::{Digest, Sha256};
    let command = command.as_std();
    let mut digest = Sha256::new();
    let mut add = |value: &[u8]| {
        digest.update(value.len().to_le_bytes());
        digest.update(value);
    };
    add(command.get_program().as_encoded_bytes());
    add(command.get_current_dir()?.as_os_str().as_encoded_bytes());
    for path in configs {
        add(path.as_os_str().as_encoded_bytes());
        match read_signature_config(path) {
            Ok(bytes) => {
                add(&[1]);
                add(&bytes);
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => add(&[0]),
            Err(_) => return None,
        }
    }
    add(&extra.len().to_le_bytes());
    for value in extra {
        add(value);
    }
    let mut args = command.get_args();
    while let Some(arg) = args.next() {
        if arg == resume_flag {
            // The session id is the pool key already.
            args.next();
        } else if files.iter().any(|file| file.as_os_str() == arg) {
            add(b"staged-file");
            add(&read_signature_config(Path::new(arg)).ok()?);
        } else {
            add(arg.as_encoded_bytes());
        }
    }
    for (key, value) in command.get_envs() {
        add(key.as_encoded_bytes());
        add(&[u8::from(value.is_some())]);
        if let Some(value) = value {
            add(value.as_encoded_bytes());
        }
    }
    Some(digest.finalize().into())
}
