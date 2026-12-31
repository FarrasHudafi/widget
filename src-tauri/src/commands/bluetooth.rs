use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BluetoothDevice {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub category_label: String,
    pub connected: bool,
    pub battery: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BluetoothState {
    pub enabled: bool,
    pub devices: Vec<BluetoothDevice>,
}

pub struct BluetoothStore(pub Mutex<BluetoothState>);

impl Default for BluetoothStore {
    fn default() -> Self {
        Self(Mutex::new(BluetoothState {
            enabled: true,
            devices: vec![
                BluetoothDevice {
                    id: "bt-earbuds".into(),
                    name: "Earbuds".into(),
                    kind: "headphones".into(),
                    category_label: "Headphones".into(),
                    connected: true,
                    battery: Some(85),
                },
                BluetoothDevice {
                    id: "bt-keyboard".into(),
                    name: "Keyboard".into(),
                    kind: "keyboard".into(),
                    category_label: "Keyboard".into(),
                    connected: true,
                    battery: Some(60),
                },
                BluetoothDevice {
                    id: "bt-mouse".into(),
                    name: "Mouse".into(),
                    kind: "mouse".into(),
                    category_label: "Mouse".into(),
                    connected: true,
                    battery: Some(72),
                },
            ],
        }))
    }
}

/// Returns current Bluetooth adapter & paired device status.
/// Next step: wire `windows::Devices::Radios` + PnP/GATT battery queries here.
#[tauri::command]
pub fn get_bluetooth_state(store: State<'_, BluetoothStore>) -> Result<BluetoothState, String> {
    let guard = store
        .0
        .lock()
        .map_err(|_| "bluetooth state lock poisoned".to_string())?;
    Ok(guard.clone())
}

#[tauri::command]
pub fn toggle_bluetooth_power(
    store: State<'_, BluetoothStore>,
    enabled: bool,
) -> Result<BluetoothState, String> {
    let mut guard = store
        .0
        .lock()
        .map_err(|_| "bluetooth state lock poisoned".to_string())?;

    guard.enabled = enabled;
    if !enabled {
        for device in &mut guard.devices {
            device.connected = false;
        }
    } else if let Some(first) = guard.devices.first_mut() {
        first.connected = true;
    }

    Ok(guard.clone())
}

#[tauri::command]
pub fn toggle_bluetooth_device(
    store: State<'_, BluetoothStore>,
    device_id: String,
) -> Result<BluetoothState, String> {
    let mut guard = store
        .0
        .lock()
        .map_err(|_| "bluetooth state lock poisoned".to_string())?;

    if !guard.enabled {
        return Ok(guard.clone());
    }

    if let Some(device) = guard.devices.iter_mut().find(|d| d.id == device_id) {
        device.connected = !device.connected;
    }

    Ok(guard.clone())
}
