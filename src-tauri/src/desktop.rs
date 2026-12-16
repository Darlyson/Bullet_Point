//! Coisas que só existem no app desktop: ícone na bandeja do sistema,
//! atalhos globais (funcionam com o app em segundo plano) e "fechar manda
//! para a bandeja".
//!
//! O front-end recebe os pedidos por eventos (`bp://quick-add`,
//! `bp://focus-toggle`) e devolve o estado do foco por `set_focus_status`,
//! que atualiza o menu e a dica do ícone.

use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};
use tauri::{
  App, AppHandle, Emitter, Manager, Window, WindowEvent, Wry,
  menu::{Menu, MenuItem, PredefinedMenuItem},
  tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

const APP_NAME: &str = if cfg!(debug_assertions) { "Bullet Point — TESTE" } else { "Bullet Point" };

#[derive(Clone, Copy, PartialEq)]
enum Action {
  ToggleWindow,
  QuickAdd,
  FocusToggle,
}

/// Atalhos globais padrão. Ctrl+Alt+letra: não briga com o AltGr do teclado ABNT2
/// (AltGr = Ctrl+Alt), que não usa B, N nem F.
const DEFAULT_SHORTCUTS: [(&str, Action, &str, &str); 3] = [
  ("toggle", Action::ToggleWindow, "Ctrl+Alt+B", "Mostrar / esconder o app"),
  ("quickAdd", Action::QuickAdd, "Ctrl+Alt+N", "Anotação rápida no diário de hoje"),
  ("focusToggle", Action::FocusToggle, "Ctrl+Alt+F", "Iniciar / pausar o foco"),
];

#[derive(Clone)]
struct ActiveBinding {
  id: &'static str,
  action: Action,
  label: &'static str,
  keys: String,
  shortcut: Option<Shortcut>,
  ok: bool,
}

#[derive(Clone, Serialize)]
pub struct ShortcutInfo {
  id: String,
  keys: String,
  action: String,
  /// false: outro programa (ou o app instalado, na versão de teste) já usa essa combinação.
  ok: bool,
}

#[derive(Default, Serialize, Deserialize)]
struct SavedShortcuts {
  bindings: HashMap<String, String>,
}

struct DesktopState {
  tray: TrayIcon<Wry>,
  focus_item: MenuItem<Wry>,
  bindings: Mutex<Vec<ActiveBinding>>,
}

fn shortcuts_file(app: &AppHandle) -> Option<PathBuf> {
  let dir = app.path().app_config_dir().ok()?;
  let _ = fs::create_dir_all(&dir);
  Some(dir.join("shortcuts.json"))
}

fn load_saved_shortcuts(app: &AppHandle) -> HashMap<String, String> {
  let Some(path) = shortcuts_file(app) else { return HashMap::new() };
  fs::read_to_string(path)
    .ok()
    .and_then(|s| serde_json::from_str::<SavedShortcuts>(&s).ok())
    .map(|d| d.bindings)
    .unwrap_or_default()
}

fn save_shortcuts(app: &AppHandle, bindings: &[ActiveBinding]) {
  let Some(path) = shortcuts_file(app) else { return };
  let map: HashMap<String, String> = bindings
    .iter()
    .map(|b| (b.id.to_string(), b.keys.clone()))
    .collect();
  if let Ok(json) = serde_json::to_string_pretty(&SavedShortcuts { bindings: map }) {
    let _ = fs::write(path, json);
  }
}

fn to_info(bindings: &[ActiveBinding]) -> Vec<ShortcutInfo> {
  bindings
    .iter()
    .map(|b| ShortcutInfo {
      id: b.id.to_string(),
      keys: b.keys.clone(),
      action: b.label.to_string(),
      ok: b.ok,
    })
    .collect()
}

pub fn setup(app: &mut App) -> tauri::Result<()> {
  let handle = app.handle();

  // ---------- bandeja ----------
  let open = MenuItem::with_id(handle, "open", "Abrir Bullet Point", true, Some("Ctrl+Alt+B"))?;
  let quick = MenuItem::with_id(handle, "quick-add", "Anotação rápida…", true, Some("Ctrl+Alt+N"))?;
  let focus_item = MenuItem::with_id(handle, "focus", "Iniciar foco", true, Some("Ctrl+Alt+F"))?;
  let quit = MenuItem::with_id(handle, "quit", "Sair", true, None::<&str>)?;
  let menu = Menu::with_items(
    handle,
    &[&open, &quick, &focus_item, &PredefinedMenuItem::separator(handle)?, &quit],
  )?;

  let mut tray = TrayIconBuilder::with_id("main")
    .tooltip(APP_NAME)
    .menu(&menu)
    .show_menu_on_left_click(false)
    .on_menu_event(|app, event| match event.id().as_ref() {
      "open" => show_main(app),
      "quick-add" => run(app, Action::QuickAdd),
      "focus" => run(app, Action::FocusToggle),
      "quit" => app.exit(0),
      _ => {}
    })
    .on_tray_icon_event(|tray, event| {
      if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
        show_main(tray.app_handle());
      }
    });
  if let Some(icon) = handle.default_window_icon() {
    tray = tray.icon(icon.clone());
  }
  let tray = tray.build(handle)?;

  // ---------- atalhos globais ----------
  handle.plugin(
    tauri_plugin_global_shortcut::Builder::new()
      .with_handler(|app, pressed, event| {
        if event.state() != ShortcutState::Pressed {
          return;
        }
        let action = {
          let state = app.state::<DesktopState>();
          let guard = state.bindings.lock().ok();
          guard.and_then(|list| {
            list.iter().find(|b| b.shortcut == Some(*pressed)).map(|b| b.action)
          })
        };
        if let Some(a) = action {
          run(app, a);
        }
      })
      .build(),
  )?;

  let saved = load_saved_shortcuts(handle);
  let bindings: Vec<ActiveBinding> = DEFAULT_SHORTCUTS
    .iter()
    .map(|(id, action, default_keys, label)| {
      let keys = saved
        .get(*id)
        .filter(|k| !k.trim().is_empty())
        .cloned()
        .unwrap_or_else(|| (*default_keys).to_string());
      let parsed = keys.parse::<Shortcut>().ok();
      let ok = match parsed {
        Some(sc) => match handle.global_shortcut().register(sc) {
          Ok(()) => true,
          Err(e) => {
            log::warn!("atalho {keys} não registrado: {e}");
            false
          }
        },
        None => false,
      };
      ActiveBinding { id, action: *action, label, keys, shortcut: if ok { parsed } else { None }, ok }
    })
    .collect();

  app.manage(DesktopState { tray, focus_item, bindings: Mutex::new(bindings) });
  Ok(())
}

/// Traz a janela de volta (da bandeja ou minimizada) e dá foco a ela.
pub fn show_main(app: &AppHandle) {
  if let Some(w) = app.get_webview_window("main") {
    // unminimize() numa janela que não está minimizada tira ela do maximizado.
    if w.is_minimized().unwrap_or(false) {
      let _ = w.unminimize();
    }
    let _ = w.show();
    let _ = w.set_focus();
  }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickAdd {
  /// Como deixar a janela depois de salvar: "hide" (estava na bandeja),
  /// "minimize" (estava minimizada) ou "none" (já estava aberta).
  restore: &'static str,
}

fn run(app: &AppHandle, action: Action) {
  let Some(w) = app.get_webview_window("main") else { return };
  let visible = w.is_visible().unwrap_or(false);
  let minimized = w.is_minimized().unwrap_or(false);
  match action {
    Action::ToggleWindow => {
      if visible && !minimized && w.is_focused().unwrap_or(false) {
        let _ = w.hide();
      } else {
        show_main(app);
      }
    }
    Action::QuickAdd => {
      let restore = if !visible { "hide" } else if minimized { "minimize" } else { "none" };
      show_main(app);
      let _ = w.emit("bp://quick-add", QuickAdd { restore });
    }
    Action::FocusToggle => {
      let _ = w.emit("bp://focus-toggle", ());
    }
  }
}

/// Fechar a janela (botão ✕, Alt+F4) só a esconde: o app continua na
/// bandeja, com o cronômetro e os atalhos funcionando. "Sair" no menu do
/// ícone fecha de verdade.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
  if let WindowEvent::CloseRequested { api, .. } = event {
    if window.label() == "main" {
      api.prevent_close();
      let _ = window.hide();
    }
  }
}

/// O front-end avisa como está o foco: muda o texto do item no menu e a dica do ícone.
/// `async` para rodar fora da thread principal (menu e ícone mandam o trabalho para ela).
#[tauri::command]
pub async fn set_focus_status(app: AppHandle, menu_text: String, tooltip: String) -> Result<(), String> {
  let state = app.state::<DesktopState>();
  state.focus_item.set_text(menu_text).map_err(|e| e.to_string())?;
  let tip = if tooltip.is_empty() { APP_NAME.to_string() } else { format!("{APP_NAME}\n{tooltip}") };
  state.tray.set_tooltip(Some(tip)).map_err(|e| e.to_string())?;
  Ok(())
}

/// Lista dos atalhos globais e se cada um foi registrado.
#[tauri::command]
pub fn shortcut_status(app: AppHandle) -> Vec<ShortcutInfo> {
  let state = app.state::<DesktopState>();
  state
    .bindings
    .lock()
    .map(|list| to_info(&list))
    .unwrap_or_default()
}

/// Altera a combinação de teclas de um atalho global e salva em disco.
#[tauri::command]
pub fn set_shortcut(app: AppHandle, id: String, keys: String) -> Result<Vec<ShortcutInfo>, String> {
  let trimmed = keys.trim().to_string();
  let next_sc = trimmed
    .parse::<Shortcut>()
    .map_err(|_| format!("Combinação inválida: {trimmed}"))?;

  let state = app.state::<DesktopState>();
  let mut list = state.bindings.lock().map_err(|_| "Estado interno indisponível.".to_string())?;

  if list.iter().any(|b| b.id != id && b.shortcut == Some(next_sc)) {
    return Err("Essa combinação já está em uso em outro atalho do Bullet Point.".into());
  }
  let Some(idx) = list.iter().position(|b| b.id == id) else {
    return Err("Atalho não encontrado.".into());
  };

  let prev_sc = list[idx].shortcut;
  if prev_sc == Some(next_sc) {
    return Ok(to_info(&list));
  }

  if let Some(old) = prev_sc {
    let _ = app.global_shortcut().unregister(old);
  }
  match app.global_shortcut().register(next_sc) {
    Ok(()) => {
      list[idx].keys = trimmed;
      list[idx].shortcut = Some(next_sc);
      list[idx].ok = true;
      save_shortcuts(&app, &list);
      Ok(to_info(&list))
    }
    Err(e) => {
      // Restaura o anterior se o novo estiver ocupado por outro programa
      if let Some(old) = prev_sc {
        let _ = app.global_shortcut().register(old);
      }
      Err(format!("Não foi possível registrar {trimmed} (pode estar em uso por outro programa): {e}"))
    }
  }
}

/// Restaura todos os atalhos globais para os valores padrão.
#[tauri::command]
pub fn reset_shortcuts(app: AppHandle) -> Result<Vec<ShortcutInfo>, String> {
  let state = app.state::<DesktopState>();
  let mut list = state.bindings.lock().map_err(|_| "Estado interno indisponível.".to_string())?;

  for b in list.iter_mut() {
    if let Some(old) = b.shortcut.take() {
      let _ = app.global_shortcut().unregister(old);
    }
  }

  for (idx, (_, _, default_keys, _)) in DEFAULT_SHORTCUTS.iter().enumerate() {
    if let Some(b) = list.get_mut(idx) {
      let parsed = default_keys.parse::<Shortcut>().ok();
      let ok = parsed.is_some_and(|sc| app.global_shortcut().register(sc).is_ok());
      b.keys = (*default_keys).to_string();
      b.shortcut = if ok { parsed } else { None };
      b.ok = ok;
    }
  }

  if let Some(path) = shortcuts_file(&app) {
    let _ = fs::remove_file(path);
  }
  Ok(to_info(&list))
}

const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_VALUE: &str = "BulletPoint";

/// O app foi iniciado com `--minimized` (ex.: junto com o Windows)?
pub fn started_minimized() -> bool {
  std::env::args().any(|a| a == "--minimized")
}

#[tauri::command]
pub fn should_start_hidden() -> bool {
  started_minimized()
}

#[cfg(windows)]
fn autostart_status_blocking() -> bool {
  use std::os::windows::process::CommandExt;
  const CREATE_NO_WINDOW: u32 = 0x0800_0000;
  std::process::Command::new("reg")
    .args(["query", RUN_KEY, "/v", RUN_VALUE])
    .creation_flags(CREATE_NO_WINDOW)
    .output()
    .is_ok_and(|o| o.status.success())
}

#[tauri::command]
pub async fn autostart_status() -> bool {
  #[cfg(windows)]
  {
    tauri::async_runtime::spawn_blocking(autostart_status_blocking)
      .await
      .unwrap_or(false)
  }
  #[cfg(not(windows))]
  {
    false
  }
}

#[tauri::command]
pub async fn set_autostart(enabled: bool) -> Result<bool, String> {
  #[cfg(windows)]
  {
    tauri::async_runtime::spawn_blocking(move || {
      use std::os::windows::process::CommandExt;
      const CREATE_NO_WINDOW: u32 = 0x0800_0000;
      if enabled {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let cmd = format!("\"{}\" --minimized", exe.display());
        let out = std::process::Command::new("reg")
          .args(["add", RUN_KEY, "/v", RUN_VALUE, "/t", "REG_SZ", "/d", &cmd, "/f"])
          .creation_flags(CREATE_NO_WINDOW)
          .output()
          .map_err(|e| e.to_string())?;
        if !out.status.success() {
          return Err("Não foi possível registrar a inicialização com o Windows.".into());
        }
      } else {
        let _ = std::process::Command::new("reg")
          .args(["delete", RUN_KEY, "/v", RUN_VALUE, "/f"])
          .creation_flags(CREATE_NO_WINDOW)
          .output();
      }
      Ok(autostart_status_blocking())
    })
    .await
    .map_err(|e| e.to_string())?
  }
  #[cfg(not(windows))]
  {
    let _ = enabled;
    Ok(false)
  }
}
