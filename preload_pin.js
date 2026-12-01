const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('eduTimePinAPI', {
  verifyPin: (pin) => ipcRenderer.invoke('VERIFY_PANIC_PIN', pin),
  closeModal: () => ipcRenderer.invoke('CLOSE_PANIC_PIN_MODAL')
});
