import Store from "electron-store";

const store = new Store<Record<string, unknown>>({ name: "voiceforge-app" });
export default store;
