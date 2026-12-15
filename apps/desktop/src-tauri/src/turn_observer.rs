//! Lato app dei turni dei motori: collega `thock_engine_api::turn` ai registri
//! dell'app (archivio immagini della cronologia, istantanea MCP, catalogo `/`,
//! uso e costo dei turni).

/// Effetti dei turni che appartengono all'app (thock_engine_api::turn::TurnObserver).
struct AppTurnObserver;

impl thock_engine_api::turn::TurnObserver for AppTurnObserver {
    fn externalize_images(&self, value: &mut serde_json::Value) {
        crate::history::images::externalize_value(value);
    }

    fn run_ended(&self, run_id: &str) {
        crate::mcp::mark_run_ended(run_id);
    }

    fn mcp_servers(
        &self,
        run_id: &str,
        session_id: Option<&str>,
        servers: Vec<(String, Option<String>)>,
        tools: Vec<String>,
    ) {
        crate::mcp::record_from_run(run_id, session_id, servers, tools);
    }

    fn slash_commands(&self, run_id: &str, commands: Vec<String>) {
        crate::slash_commands::record_advertised(run_id, commands);
    }

    fn turn_settled(
        &self,
        turn: thock_engine_api::turn::SettledTurn<'_>,
        usage: Option<&mut serde_json::Value>,
    ) {
        crate::usage_cost::record_turn(turn, usage);
    }
}

/// Collega i turni dei motori ai registri dell'app (immagini della cronologia,
/// istantanea MCP, comandi `/`). Una volta all'avvio; idempotente.
pub fn install() {
    thock_engine_api::turn::install_observer(Box::new(AppTurnObserver));
}
