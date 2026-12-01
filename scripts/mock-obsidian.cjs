module.exports = {
  normalizePath: (p) => p,
  getLanguage: () => "en",
  TFile: class TFile {},
  setIcon: () => {},
  // Notices shown, in order, so a check can read what the user was told.
  notices: [],
  Notice: class Notice { constructor(message) { module.exports.notices.push(message); } },
};
