module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    versionCode: process.env.SKILLIO_VERSION_CODE ? Number(process.env.SKILLIO_VERSION_CODE) : 2,
  },
});
