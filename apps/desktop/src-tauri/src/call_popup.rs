//! The incoming call window: someone is calling the user in a DM, and the app says so in a small
//! window of its own over every other app (as Discord does), wherever the main window is. The main
//! page opens it while the call rings and closes it after (`web/src/platform/call-popup.ts`); the
//! window shows `call-popup.html` (`web/public/`), which asks for what to show and sends back
//! Accept or Decline. Accept brings the main window to the front, where the page joins the call.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, WebviewUrl, WebviewWindowBuilder};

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
    token: String,
    caller: String,
    subtitle: String,
    avatar_url: Option<String>,
    palette: HashMap<String, String>,
    dark: bool,
}

#[derive(Default)]
pub struct CallPopupState(Mutex<HashMap<String, CallPopupContent>>);

fn build_owned<W>(
    state: &CallPopupState,
    label: &str,
    build: impl FnOnce() -> Result<W, String>,
    discard: impl FnOnce(&W) -> Result<(), String>,
) -> Result<W, String> {
    let window = build().inspect_err(|_| {
        if let Ok(mut calls) = state.0.lock() {
            calls.remove(label);
        }
    })?;
    // Close may have removed the reservation before Tauri registered a window.
    // Drop the lock before destruction, which can re-enter through window events.
    let current = state.0.lock().is_ok_and(|calls| calls.contains_key(label));
    if !current {
        discard(&window)?;
        return Err("expired popup".into());
    }
    Ok(window)
}

/// A unique window per subscription keeps queued input bound to its original ring.
#[tauri::command]
pub async fn call_popup_open<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, CallPopupState>,
    token: String,
    caller: String,
    subtitle: String,
    avatar_url: Option<String>,
    palette: Option<HashMap<String, String>>,
    dark: Option<bool>,
) -> Result<(), String> {
    if token.len() != 36 || !token.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return Err("invalid popup token".into());
    }
    let label = format!("call-{token}");
    let content = CallPopupContent {
        token: token.clone(),
        caller,
        subtitle,
        avatar_url,
        palette: palette.unwrap_or_default(),
        dark: dark.unwrap_or(false),
    };
    {
        let mut calls = state.0.lock().map_err(|e| e.to_string())?;
        if calls.contains_key(&label) {
            return Err("duplicate popup".into());
        }
        calls.insert(label.clone(), content);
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
    let window = build_owned(
        &state,
        &label,
        || {
            WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("call-popup.html".into()))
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
                .map_err(|e| e.to_string())
        },
        |window| window.destroy().map_err(|e| e.to_string()),
    )?;
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let state = app.state::<CallPopupState>();
            if let Ok(mut calls) = state.0.lock() {
                calls.remove(&label);
            }
            let _ = report(&app, &token, "fallback");
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn call_popup_close<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, CallPopupState>,
    token: String,
) -> Result<(), String> {
    let label = format!("call-{token}");
    state.0.lock().map_err(|e| e.to_string())?.remove(&label);
    if let Some(window) = app.get_webview_window(&label) {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn call_popup_content<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    state: State<'_, CallPopupState>,
) -> Result<CallPopupContent, String> {
    state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .get(window.label())
        .cloned()
        .ok_or("expired popup".into())
}

fn report<R: Runtime>(app: &AppHandle<R>, token: &str, action: &str) -> Result<(), String> {
    app.emit_to(
        "main",
        "call-popup:action",
        serde_json::json!({"token":token, "action":action}),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn call_popup_action<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::WebviewWindow<R>,
    state: State<'_, CallPopupState>,
    token: String,
    action: String,
) -> Result<(), String> {
    if !matches!(action.as_str(), "ready" | "accept" | "decline")
        || !window.is_visible().map_err(|e| e.to_string())?
    {
        return Err("invalid popup action".into());
    }
    {
        let mut calls = state.0.lock().map_err(|e| e.to_string())?;
        dispatch(&mut calls, window.label(), &token, &action, || {
            report(&app, &token, &action)
        })?;
        if action == "ready" {
            return Ok(());
        }
    }
    if action == "accept" {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.show();
            let _ = main.unminimize();
            let _ = main.set_focus();
        }
    }
    window.close().map_err(|e| e.to_string())
}

// Keep ownership until the main window receives the action. Duplicate clicks and
// old windows cannot consume another call, even if a previous delivery failed.
fn dispatch(
    calls: &mut HashMap<String, CallPopupContent>,
    label: &str,
    token: &str,
    action: &str,
    emit: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if calls.get(label).is_none_or(|c| c.token != token) {
        return Err("expired popup".into());
    }
    emit()?;
    if action != "ready" {
        calls.remove(label);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn closing_during_construction_destroys_only_the_late_window() {
        let state = CallPopupState::default();
        let calls = &state.0;
        calls
            .lock()
            .unwrap()
            .insert("old".into(), CallPopupContent::default());
        let mut destroyed = Vec::new();
        let late = build_owned(
            &state,
            "old",
            || {
                // Close before the window is discoverable, followed by another ring.
                let mut active = calls.lock().unwrap();
                active.remove("old");
                active.insert("new".into(), CallPopupContent::default());
                Ok(17)
            },
            |window| {
                assert!(
                    calls.try_lock().is_ok(),
                    "window destruction can re-enter the host"
                );
                destroyed.push(*window);
                Ok(())
            },
        );
        assert!(late.is_err());
        assert_eq!(destroyed, [17]);
        assert_eq!(
            build_owned(&state, "new", || Ok(18), |_| panic!("current window")).unwrap(),
            18
        );
        let failed = build_owned::<i32>(
            &state,
            "new",
            || Err("refused".into()),
            |_| panic!("no window"),
        );
        assert!(failed.is_err());
        assert!(calls.lock().unwrap().is_empty());
    }

    #[test]
    fn only_a_current_delivered_answer_consumes_the_ring() {
        let mut calls = HashMap::from([(
            "call-b".to_owned(),
            CallPopupContent {
                token: "b".into(),
                ..Default::default()
            },
        )]);
        for (label, token) in [("call-a", "a"), ("call-b", "a")] {
            assert!(dispatch(&mut calls, label, token, "accept", || panic!(
                "stale delivery"
            ))
            .is_err());
        }
        dispatch(&mut calls, "call-b", "b", "ready", || Ok(())).unwrap();
        assert!(dispatch(&mut calls, "call-b", "b", "accept", || Err(
            "unavailable".into()
        ))
        .is_err());
        dispatch(&mut calls, "call-b", "b", "accept", || Ok(())).unwrap();
        assert!(dispatch(&mut calls, "call-b", "b", "decline", || panic!(
            "duplicate delivery"
        ))
        .is_err());
    }
}
