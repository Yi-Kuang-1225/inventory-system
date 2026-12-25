/**
 * 系統預設設定檔
 *
 * 部署完 Google Apps Script (GAS) 網頁應用程式後，
 * 將得到的 https://script.google.com/macros/s/.../exec 網址貼到下方 GAS_API_URL。
 * 推上 GitHub Pages 後，所有裝置開啟網頁就會自動連線，不需每支手機重複設定。
 *
 * 若留空，系統會自動以「本機示範模式」執行，也可以在網頁內的「設定」分頁手動貼上網址。
 */
window.APP_CONFIG = {
  GAS_API_URL: 'https://script.google.com/macros/s/AKfycbzJa5inUxBc0-ElhqIPZ3zVHzo6D_xAdRhYN8nhnMBdihqPQq91aK_gyJRZJFA2ROYyjw/exec',
  APP_TITLE: '條碼庫存盤點系統'
};
