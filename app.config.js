// app.json, plus the invite site when there is one: its links then open the app instead of the browser.
module.exports = ({ config }) => {
  const site = process.env.EXPO_PUBLIC_INVITE_URL;
  if (!site) return config;
  const { host } = new URL(site);
  return {
    ...config,
    ios: { ...config.ios, associatedDomains: [`applinks:${host}`] },
    android: {
      ...config.android,
      intentFilters: [
        { action: 'VIEW', autoVerify: true, data: [{ scheme: 'https', host, path: '/i' }], category: ['BROWSABLE', 'DEFAULT'] },
      ],
    },
  };
};
