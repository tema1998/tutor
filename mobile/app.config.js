const { withAndroidManifest } = require("expo/config-plugins");

function withReleaseSchemes(config) {
  return withAndroidManifest(config, mod => {
    const otherSchemes = config.extra.channel === "ngrok" ? ["skillio", "by.skillio.app"] : ["skillio-ngrok", "by.skillio.app.ngrok"];
    for (const application of mod.modResults.manifest.application || []) {
      for (const activity of application.activity || []) {
        for (const filter of activity["intent-filter"] || []) {
          if (filter.data) filter.data = filter.data.filter(data => !otherSchemes.includes(data.$?.["android:scheme"]));
        }
      }
    }
    return mod;
  });
}

module.exports = ({ config }, env = process.env) => {
  const apiUrl = env.EXPO_PUBLIC_API_URL || config.extra?.apiUrl;
  const webUrl = env.EXPO_PUBLIC_WEB_URL || config.extra?.webUrl;
  const isNgrok = value => !!value && /\.(ngrok-free\.dev|ngrok-free\.app|ngrok\.io|ngrok\.app)$/i.test(new URL(value).hostname);
  const ngrok = isNgrok(apiUrl);
  if (ngrok !== isNgrok(webUrl)) throw new Error("API and web URLs must use the same release channel");
  return {
    ...config,
    plugins: [...(config.plugins || []), withReleaseSchemes],
    name: ngrok ? "Skillio NGROK" : config.name,
    scheme: ngrok ? "skillio-ngrok" : config.scheme,
    extra: { ...config.extra, apiUrl, webUrl, channel: ngrok ? "ngrok" : "production" },
    android: {
      ...config.android,
      package: ngrok ? "by.skillio.app.ngrok" : config.android?.package,
      versionCode: env.SKILLIO_VERSION_CODE ? Number(env.SKILLIO_VERSION_CODE) : 2,
    },
  };
};
