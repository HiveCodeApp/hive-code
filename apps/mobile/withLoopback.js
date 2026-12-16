const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

// A private SSH forward terminates on the phone's IPv4 loopback address.
// Keep non-local cleartext requests disabled, including in the WebView.
module.exports = function withLoopback(config) {
  config = withAndroidManifest(config, (mod) => {
    mod.modResults.manifest.application[0].$['android:networkSecurityConfig'] = '@xml/hive_network';
    return mod;
  });
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const dir = join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, 'hive_network.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false"/>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
  </domain-config>
</network-security-config>
`,
        'utf8',
      );
      return mod;
    },
  ]);
};
