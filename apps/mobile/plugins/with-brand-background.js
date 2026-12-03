const { withAndroidStyles } = require('expo/config-plugins');

// Keep the native launch window on the same dark background as the app.
// The template otherwise supplies a white image before React Native starts.
module.exports = config => withAndroidStyles(config, mod => {
  const style = mod.modResults.resources.style.find(item => item.$.name === 'Theme.App.SplashScreen');
  if (!style) throw new Error('Android launch theme changed; review the brand background plugin.');
  const color = config.backgroundColor;
  if (!/^#[0-9a-f]{6}$/i.test(color || '')) throw new Error('Set a solid app background color.');
  style.item ||= [];
  for (const name of ['android:windowBackground', 'android:windowSplashScreenBackground']) {
    const existing = style.item.find(item => item.$.name === name);
    if (existing) existing._ = color;
    else style.item.push({ $: { name }, _: color });
  }
  return mod;
});
