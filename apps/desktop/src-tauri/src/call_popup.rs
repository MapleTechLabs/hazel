//! The incoming call window: someone is calling the user in a DM, and the app says so in a small
//! window of its own over every other app (as Discord does), wherever the main window is. The main
//! page opens it while the call rings and closes it after (`web/src/platform/call-popup.ts`); the
//! window shows `call-popup.html` (`web/public/`), which asks for what to show and sends back
//! Accept or Decline. Accept brings the main window to the front, where the page joins the call.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "call";
const WIDTH: f64 = 360.0;
const HEIGHT: f64 = 88.0;
/// From the screen's top right corner, in logical pixels: clear of the menu bar.
const MARGIN: f64 = 16.0;
const TOP: f64 = 40.0;

/// What the window shows: the call that rings now, in the app's theme as the main page resolved it
/// (its preset's colors by token name, and whether it is dark).
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallPopupContent {
    caller: String,
    subtitle: String,
    avatar_url: Option<String>,
    palette: HashMap<String, String>,
    dark: bool,
}

#[derive(Default)]
pub struct CallPopupState(Mutex<CallPopupContent>);

/// Shows the window for `caller`'s call (a ringing call replaces the last one's content).
#[tauri::command]
pub fn call_popup_open<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, CallPopupState>,
    caller: String,
    subtitle: String,
    avatar_url: Option<String>,
    palette: Option<HashMap<String, String>>,
    dark: Option<bool>,
) -> Result<(), String> {
    let content = CallPopupContent {
        caller,
        subtitle,
        avatar_url,
        palette: palette.unwrap_or_default(),
        dark: dark.unwrap_or(false),
    };
    *state.0.lock().map_err(|e| e.to_string())? = content.clone();
    if let Some(window) = app.get_webview_window(LABEL) {
        // Already open: it shows the new call.
        let _ = window.emit_to(LABEL, "call-popup:content", content);
        let _ = window.show();
        return Ok(());
    }
    let (x, y) = match app.primary_monitor() {
        Ok(Some(monitor)) => {
            let scale = monitor.scale_factor();
            let size = monitor.size().to_logical::<f64>(scale);
            let origin = monitor.position().to_logical::<f64>(scale);
            (origin.x + size.width - WIDTH - MARGIN, origin.y + TOP)
        }
        _ => (MARGIN, TOP),
    };
    WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("call-popup.html".into()))
        .title("Incoming call")
        .inner_size(WIDTH, HEIGHT)
        .position(x, y)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        // It appears without taking the keyboard from whatever the user is typing in.
        .focused(false)
        .shadow(true)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Closes the window, if it is open: the call was answered elsewhere or stopped ringing.
#[tauri::command]
pub fn call_popup_close<R: Runtime>(app: AppHandle<R>) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.close();
    }
}

/// What the window shows, asked by the window itself once it has loaded.
#[tauri::command]
pub fn call_popup_content(state: State<'_, CallPopupState>) -> Result<CallPopupContent, String> {
    state.0.lock().map(|content| content.clone()).map_err(|e| e.to_string())
}

/// Accept or Decline, pressed in the window: the main page hears it, and the window closes.
#[tauri::command]
pub fn call_popup_action<R: Runtime>(app: AppHandle<R>, action: String) -> Result<(), String> {
    if action != "accept" && action != "decline" {
        return Err(format!("unknown action {action}"));
    }
    if action == "accept" {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.show();
            let _ = main.unminimize();
            let _ = main.set_focus();
        }
    }
    app.emit_to("main", "call-popup:action", action).map_err(|e| e.to_string())?;
    call_popup_close(app);
    Ok(())
}
