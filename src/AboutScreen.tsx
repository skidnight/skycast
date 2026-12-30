// About & Data Sources: app name/version, publisher, privacy policy, support contact, and a credit line
// with links for every third-party service SkyCast calls. Opened from the footer on the main screen.
import { Linking, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { activeCredits, APP_BUILD, APP_NAME, APP_VERSION, PRIVACY_POLICY_URL, PUBLISHER, PUBLISHER_URL, SUPPORT_EMAIL, tipJarUrl } from './appInfo';
import { C, t } from './theme';

const open = (url: string) => Linking.openURL(url).catch(() => {});

function Link({ url, children }: { url: string; children: string }) {
  return (
    <Text accessibilityRole="link" onPress={() => open(url)} style={{ color: C.link }}>
      {children}
    </Text>
  );
}

export default function AboutScreen({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const tipUrl = tipJarUrl(Platform.OS);
  return (
    <Modal visible={visible} animationType="slide" presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : undefined} onRequestClose={onClose}>
      <SafeAreaProvider>
        <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
            <Text style={{ flex: 1, color: C.text, fontSize: 22, fontWeight: '700' }}>About & data sources</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={t.pill}>
              <Text style={{ color: C.text, fontWeight: '600' }}>Done</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }}>
            <View style={t.card}>
              <Text style={t.h2}>
                {APP_NAME} {APP_VERSION} <Text style={[t.dim, { fontWeight: '400' }]}>(build {APP_BUILD})</Text>
              </Text>
              <Text style={[t.text, { lineHeight: 20 }]}>
                The honest forecast: several independent weather models side by side, how much they agree, and how right they have been
                where you are. Made by <Link url={PUBLISHER_URL}>{PUBLISHER}</Link>.
              </Text>
              <View style={[t.srcRow, { marginTop: 8 }]}>
                <Text style={[t.text, { flex: 1 }]}>Privacy policy</Text>
                <Link url={PRIVACY_POLICY_URL}>{PRIVACY_POLICY_URL.replace('https://', '')}</Link>
              </View>
              {tipUrl && (
                <View style={t.srcRow}>
                  <Text style={[t.text, { flex: 1 }]}>Tip jar</Text>
                  <Link url={tipUrl}>Buy me a coffee</Link>
                </View>
              )}
              <View style={[t.srcRow, { borderBottomWidth: 0 }]}>
                <Text style={[t.text, { flex: 1 }]}>Support</Text>
                <Link url={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`${APP_NAME} ${APP_VERSION}`)}`}>{SUPPORT_EMAIL}</Link>
              </View>
              <Text style={[t.small, { color: C.dim, marginTop: 6, lineHeight: 17 }]}>
                Free, with no ads, no subscription, no account, no tracking and no server of our own: forecasts are fetched straight from the providers below and your location
                and saved places stay on this device.
              </Text>
            </View>

            <View style={t.card}>
              <Text style={t.h2}>Data sources & credits</Text>
              <Text style={[t.dim, { marginBottom: 4, lineHeight: 18 }]}>
                SkyCast combines, weights and peak-corrects this data; the blended forecast, confidence and scorecard are SkyCast&apos;s own
                work and are not endorsed by any provider.
              </Text>
              {activeCredits().map((c, i, all) => (
                <View key={c.name} style={[t.srcRow, { flexDirection: 'column', alignItems: 'flex-start', gap: 2 }, i === all.length - 1 && { borderBottomWidth: 0 }]}>
                  <Text style={[t.text, { fontWeight: '700' }]}>{c.name}</Text>
                  <Text style={[t.small, { lineHeight: 17 }]}>
                    <Link url={c.url}>{c.line}</Link>
                  </Text>
                  <Text style={[t.small, { color: C.dim, lineHeight: 17 }]}>{c.used}</Text>
                  <Text style={[t.small, { color: C.dim }]}>
                    Licence: {c.licenceUrl ? <Link url={c.licenceUrl}>{c.licence}</Link> : c.licence}
                  </Text>
                </View>
              ))}
            </View>
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
