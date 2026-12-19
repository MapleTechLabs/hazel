#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{command, Emitter, Manager};

mod call_popup;

/// The desktop sign-in vault (`@hazel/auth/desktop`): one opaque JSON record holding the app's
/// session and any sign-in in progress, kept in the OS keychain (Keychain, Credential Manager,
/// Secret Service). The webview never sees the keychain itself, only this record.
const VAULT_SERVICE: &str = "com.hazel.app";
const VAULT_ACCOUNT: &str = "auth";

#[cfg(desktop)]
fn vault_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(VAULT_SERVICE, VAULT_ACCOUNT).map_err(|error| error.to_string())
}

#[command]
fn auth_vault_read() -> Result<Option<String>, String> {
    #[cfg(desktop)]
    {
        match vault_entry()?.get_password() {
            Ok(record) => Ok(Some(record)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }
    #[cfg(not(desktop))]
    Err("unsupported".into())
}

#[command]
fn auth_vault_write(record: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        vault_entry()?
            .set_password(&record)
            .map_err(|error| error.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = record;
        Err("unsupported".into())
    }
}

#[derive(serde::Deserialize)]
struct AuthRequest {
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
}

#[derive(serde::Serialize)]
struct AuthResponse {
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
}

/// The auth API's native mode (`@yielded/auth`) refuses any request a browser could have sent: one
/// with an `Origin`, `Sec-Fetch-*` or cookies. The webview's fetch always sends
/// `Origin: tauri://localhost`, so the desktop sign-in and session calls go out from here instead,
/// without those headers, cookies or redirects. Only the API's `/auth/` routes.
#[command]
async fn auth_http(request: AuthRequest) -> Result<AuthResponse, String> {
    #[cfg(desktop)]
    {
        use std::sync::OnceLock;
        static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

        let url = reqwest::Url::parse(&request.url).map_err(|error| error.to_string())?;
        let is_local = matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
        if !(url.scheme() == "https" || (cfg!(debug_assertions) && is_local))
            || !url.path().starts_with("/auth/")
        {
            return Err(format!("not an auth API URL: {url}"));
        }

        let client = match CLIENT.get() {
            Some(client) => client,
            None => {
                if rustls::crypto::CryptoProvider::get_default().is_none() {
                    let _ = rustls::crypto::ring::default_provider().install_default();
                }
                let client = reqwest::Client::builder()
                    .redirect(reqwest::redirect::Policy::none())
                    .timeout(std::time::Duration::from_secs(30))
                    .build()
                    .map_err(|error| error.to_string())?;
                CLIENT.get_or_init(|| client)
            }
        };

        let method = reqwest::Method::from_bytes(request.method.as_bytes())
            .map_err(|error| error.to_string())?;
        let mut builder = client.request(method, url);
        for (name, value) in request.headers {
            let lower = name.to_ascii_lowercase();
            if lower == "origin"
                || lower == "cookie"
                || lower == "host"
                || lower.starts_with("sec-")
            {
                continue;
            }
            builder = builder.header(name, value);
        }
        if let Some(body) = request.body {
            builder = builder.body(body);
        }

        let response = builder.send().await.map_err(|error| error.to_string())?;
        let status = response.status().as_u16();
        let headers = response
            .headers()
            .iter()
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_string())))
            .collect();
        let body = response.text().await.map_err(|error| error.to_string())?;
        Ok(AuthResponse {
            status,
            headers,
            body,
        })
    }
    #[cfg(not(desktop))]
    {
        let _ = request;
        Err("unsupported".into())
    }
}

/// Holding a key should open the macOS accent picker (e.g. hold "s" for "ß") instead of
/// repeating it. The webview doesn't turn this on by itself, so register it as the app default.
/// A user's own `defaults write` setting still wins over this.
#[cfg(target_os = "macos")]
fn enable_press_and_hold() {
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSDictionary, NSNumber, NSString, NSUserDefaults};

    let key = NSString::from_str("ApplePressAndHoldEnabled");
    let value = NSNumber::new_bool(true);
    let value: &AnyObject = &value;
    let defaults = NSDictionary::from_slices(&[&*key], &[value]);
    unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&defaults) };
}

/// The CEF runtime. Chrome's background services the app has no use for are off: the
/// optimization guide (hint fetches, model downloads, the on-device model service it starts a
/// few minutes in) and the media router (Cast discovery, which scans the local network).
/// A debug build started with `HAZEL_DEVTOOLS_PORT` serves Chromium's DevTools protocol on that
/// port (localhost only), for profiling; release builds never do.
#[cfg(target_os = "macos")]
fn cef_runtime() -> tauri_runtime_cef::Cef {
    let cef = tauri_runtime_cef::Cef::default().disable_features([
        "OptimizationHints",
        "OptimizationHintsFetching",
        "OptimizationGuideModelDownloading",
        "OptimizationGuideOnDeviceModel",
        "MediaRouter",
        "DialMediaRouteProvider",
    ]);
    #[cfg(debug_assertions)]
    if let Some(port) = std::env::var("HAZEL_DEVTOOLS_PORT")
        .ok()
        .and_then(|port| port.parse().ok())
    {
        // The packaged smoke owns its entire profile, including Chromium state
        // left when a previous run exited before the last window closed.
        let cef = match std::env::var_os("HAZEL_CEF_TEST_PROFILE") {
            Some(path) => cef.root_cache_path(path),
            None => cef,
        };
        return cef.remote_debugging(tauri_runtime_cef::RemoteDebugging::Port {
            port,
            allowed_origins: Vec::new(),
        });
    }
    cef
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "macos")]
    enable_press_and_hold();

    // macOS: Chromium (CEF) instead of WKWebView, which paces the page at 60 fps on 120 Hz
    // displays. Windows and Linux: the system webview (WebView2, WebKitGTK).
    #[cfg(target_os = "macos")]
    let builder = tauri::Builder::default().runtime(cef_runtime());
    #[cfg(not(target_os = "macos"))]
    let builder = tauri::Builder::default().runtime(tauri_runtime_wry::Wry::default());

    // Must be the first plugin: a second launch (a `com.hazel.app://` link on Windows and
    // Linux) hands its arguments to the running app, and the deep-link plugin picks them up.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    let builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .manage(call_popup::CallPopupState::default())
        .invoke_handler(tauri::generate_handler![
            auth_vault_read,
            auth_vault_write,
            auth_http,
            call_popup::call_popup_open,
            call_popup::call_popup_close,
            call_popup::call_popup_content,
            call_popup::call_popup_action
        ]);

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    builder
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // macOS registers the link schemes from the bundle; Windows and Linux at runtime.
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                app.deep_link().register_all()?;
            }

            // A click on one of the app's notifications brings the window to the front; the page
            // opens the message itself (`web/src/core/lib/native-notifications.ts`).
            #[cfg(desktop)]
            {
                use tauri_plugin_notification::NotificationExt;
                let app_handle = app.handle().clone();
                app.notification().on_action(move |performed| {
                    if performed.action_id() != "tap" {
                        return;
                    }
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                })?;
            }

            // Windows and Linux keep the system's own titlebar; on macOS the window draws its
            // content under the traffic lights (`titleBarStyle`, `trafficLightPosition`).

            // Create native menu
            #[cfg(desktop)]
            {
                let settings =
                    MenuItem::with_id(app, "settings", "Settings...", true, Some("CmdOrCtrl+,"))?;
                let check_updates = MenuItem::with_id(
                    app,
                    "check_updates",
                    "Check for Updates...",
                    true,
                    None::<&str>,
                )?;

                let app_submenu = Submenu::with_items(
                    app,
                    "Hazel",
                    true,
                    &[
                        &settings,
                        &check_updates,
                        #[cfg(target_os = "macos")]
                        &PredefinedMenuItem::separator(app)?,
                        #[cfg(target_os = "macos")]
                        &PredefinedMenuItem::hide(app, None::<&str>)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::quit(app, Some("Quit Hazel"))?,
                    ],
                )?;

                let new_channel =
                    MenuItem::with_id(app, "new_channel", "New Channel...", true, None::<&str>)?;
                let invite =
                    MenuItem::with_id(app, "invite", "Invite People...", true, None::<&str>)?;

                let file_submenu = Submenu::with_items(
                    app,
                    "File",
                    true,
                    &[&new_channel, &PredefinedMenuItem::separator(app)?, &invite],
                )?;

                #[cfg(target_os = "macos")]
                let edit_submenu = Submenu::with_items(
                    app,
                    "Edit",
                    true,
                    &[
                        &PredefinedMenuItem::undo(app, None::<&str>)?,
                        &PredefinedMenuItem::redo(app, None::<&str>)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::cut(app, None::<&str>)?,
                        &PredefinedMenuItem::copy(app, None::<&str>)?,
                        &PredefinedMenuItem::paste(app, None::<&str>)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::select_all(app, None::<&str>)?,
                    ],
                )?;
                #[cfg(not(target_os = "macos"))]
                let edit_submenu = Submenu::with_items(
                    app,
                    "Edit",
                    true,
                    &[
                        &PredefinedMenuItem::cut(app, None::<&str>)?,
                        &PredefinedMenuItem::copy(app, None::<&str>)?,
                        &PredefinedMenuItem::paste(app, None::<&str>)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::select_all(app, None::<&str>)?,
                    ],
                )?;

                #[cfg(target_os = "macos")]
                let window_submenu = Submenu::with_items(
                    app,
                    "Window",
                    true,
                    &[&PredefinedMenuItem::minimize(app, None::<&str>)?],
                )?;

                #[cfg(target_os = "macos")]
                let menu = Menu::with_items(
                    app,
                    &[&app_submenu, &file_submenu, &edit_submenu, &window_submenu],
                )?;
                #[cfg(not(target_os = "macos"))]
                let menu = Menu::with_items(app, &[&app_submenu, &file_submenu, &edit_submenu])?;
                app.set_menu(menu)?;

                // Handle menu events
                let app_handle = app.handle().clone();
                app.on_menu_event(move |_app, event| match event.id().as_ref() {
                    "settings" => {
                        let _ = app_handle.emit("menu-open-settings", ());
                    }
                    "check_updates" => {
                        let _ = app_handle.emit("menu-check-updates", ());
                    }
                    "new_channel" => {
                        let _ = app_handle.emit("menu-new-channel", ());
                    }
                    "invite" => {
                        let _ = app_handle.emit("menu-invite", ());
                    }
                    _ => {}
                });
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
