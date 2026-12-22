use super::{alias_table_catalog, promote_default, run_probe, AliasFields, EngineModel};

/// Grok's local catalog: the `[model."<alias>"]` tables in
/// $GROK_HOME/config.toml — id = alias, one of the two things `grok -m`
/// resolves. The other, the built-in names, comes from `grok models`.
pub(super) fn grok_local_models() -> Vec<EngineModel> {
    let home = crate::engine::engine_home(Some("GROK_HOME"), ".grok");
    let Ok(content) = std::fs::read_to_string(home.join("config.toml")) else {
        return Vec::new();
    };
    parse_grok_config_models(&content)
}

/// `[model."<alias>"]` tables → catalog entries (id = alias, label = the
/// table's `name`, context window from `context_window`). The CLI's current
/// pick — `[models].default`, or the top-level `model` scalar — leads the
/// list; remaining aliases follow sorted. A bare top-level `model` with no
/// tables still yields that single entry. Malformed TOML yields an empty
/// catalog (the frontend falls back to provider-config models).
pub fn parse_grok_config_models(content: &str) -> Vec<EngineModel> {
    const FIELDS: AliasFields = AliasFields {
        name_keys: &["name"],
        context_keys: &["context_window"],
        provider_key: None,
    };
    let Ok(root) = content.parse::<toml::Value>() else {
        return Vec::new();
    };
    let current = root
        .get("models")
        .and_then(|v| v.get("default"))
        .and_then(toml::Value::as_str)
        .or_else(|| root.get("model").and_then(toml::Value::as_str))
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string);
    let mut models = alias_table_catalog(&root, "model", "grok", &FIELDS);
    if models.is_empty() {
        // Scalar `model = "…"` and no tables: that id alone is what runs.
        return current
            .into_iter()
            .map(|id| EngineModel {
                id,
                name: None,
                description: None,
                provider: "grok".to_string(),
                context_window: None,
            })
            .collect();
    }
    promote_default(&mut models, current.as_deref());
    models
}

/// `grok models`: built-in names and config aliases, current pick starred.
/// Skipped until Grok has run once (no $GROK_HOME): there is no account to
/// list, and a lazily installed CLI would start its download here.
pub(super) async fn run_grok_models(bin: &str) -> Result<Vec<EngineModel>, String> {
    if !crate::engine::engine_home(Some("GROK_HOME"), ".grok").is_dir() {
        return Err("grok has never run here".to_string());
    }
    let models = parse_grok_models(&run_probe(bin, &["models"], "models").await?);
    if models.is_empty() {
        return Err("grok models listed nothing".to_string());
    }
    Ok(models)
}

/// Rows after "Available models:", as `  * id (default)` or `  - id`.
pub fn parse_grok_models(stdout: &str) -> Vec<EngineModel> {
    let mut models: Vec<EngineModel> = Vec::new();
    let mut default = None;
    for line in stdout
        .lines()
        .skip_while(|line| line.trim() != "Available models:")
        .skip(1)
    {
        let line = line.trim();
        let Some(row) = line.strip_prefix("* ").or_else(|| line.strip_prefix("- ")) else {
            continue;
        };
        let Some(id) = row.split_whitespace().next() else {
            continue;
        };
        if line.starts_with('*') {
            default = Some(id.to_string());
        }
        if models.iter().all(|model| model.id != id) {
            models.push(EngineModel {
                id: id.to_string(),
                name: None,
                description: None,
                provider: "grok".to_string(),
                context_window: None,
            });
        }
    }
    promote_default(&mut models, default.as_deref());
    models
}

/// The config tables (names, context windows, current default) plus every
/// other model the CLI listed. An alias removed from the config since then is
/// still in `probed`; the next time the list is opened drops it.
pub(super) fn merge_probed(local: Vec<EngineModel>, probed: &[EngineModel]) -> Vec<EngineModel> {
    let mut models = local;
    for row in probed {
        if models.iter().all(|model| model.id != row.id) {
            models.push(row.clone());
        }
    }
    models
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grok_models_lists_builtins_and_aliases_default_first() {
        let stdout = "You are not authenticated.\n\nDefault model: mio\n\nAvailable models:\n  - grok-4.6\n  - grok-4.5\n  * mio (default)\n";
        let probed = parse_grok_models(stdout);
        let ids = |models: &[EngineModel]| -> Vec<String> {
            models.iter().map(|m| m.id.clone()).collect()
        };
        assert_eq!(ids(&probed), vec!["mio", "grok-4.6", "grok-4.5"]);
        let local = parse_grok_config_models(
            "[models]\ndefault = \"mio\"\n[model.mio]\nname = \"Mio\"\n",
        );
        let merged = merge_probed(local, &probed);
        assert_eq!(ids(&merged), vec!["mio", "grok-4.6", "grok-4.5"]);
        assert_eq!(merged[0].name.as_deref(), Some("Mio"));
        assert!(parse_grok_models("error: - nothing\n").is_empty());
    }

    #[test]
    fn grok_config_models_default_first_then_sorted() {
        let toml = "\
[models]
default = \"grok-4.6\"

[model.\"grok-4.5\"]
name = \"Grok 4.5\"
context_window = 131072

[model.\"grok-4.6\"]
name = \"Grok 4.6\"
api_backend = \"responses\"
context_window = 200000
";
        let models = parse_grok_config_models(toml);
        let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, vec!["grok-4.6", "grok-4.5"]);
        assert_eq!(models[0].name.as_deref(), Some("Grok 4.6"));
        assert_eq!(models[0].context_window, Some(200_000));
        assert_eq!(models[1].context_window, Some(131_072));
    }

    #[test]
    fn grok_config_models_scalar_model_is_single_entry() {
        // No [model.*] tables: the top-level scalar is all the CLI can run.
        let models = parse_grok_config_models("model = \"grok-4.6\"\n");
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].id, "grok-4.6");
        assert!(parse_grok_config_models("not [valid").is_empty());
        assert!(parse_grok_config_models("[session]\n").is_empty());
    }

    #[test]
    fn grok_config_models_name_matching_alias_is_dropped() {
        let toml = "\
[model.\"grok-4.6\"]
name = \"grok-4.6\"
";
        let models = parse_grok_config_models(toml);
        assert_eq!(models.len(), 1);
        // name identical to the alias carries no information — dropped.
        assert_eq!(models[0].name, None);
    }
}
