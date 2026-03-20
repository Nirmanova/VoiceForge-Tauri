const { contextBridge: pillCtx, ipcRenderer: pillIpc } = require("electron");

pillCtx.exposeInMainWorld("pillAPI", {
  onShow: (cb: () => void) => {
    pillIpc.on("pill:show", cb);
  },
  onState: (cb: (state: unknown) => void) => {
    pillIpc.on("pill:state", (_e: unknown, state: unknown) => cb(state));
  },
  onHideRequest: (cb: () => void) => {
    pillIpc.on("pill:hide-request", cb);
  },
  closeRequested: () => {
    pillIpc.send("pill:close-requested");
  },
});
