// Footer for the forecast screens: the Open-Meteo credit its licence asks for next to the data, and the
// entry point to the About & Data Sources screen.
import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import AboutScreen from './AboutScreen';
import { C, t } from './theme';

export default function AttributionFooter() {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ alignItems: 'center', paddingVertical: 8, gap: 4 }}>
      <Text style={[t.small, { color: C.dim, textAlign: 'center' }]}>
        <Text accessibilityRole="link" onPress={() => Linking.openURL('https://open-meteo.com/').catch(() => {})} style={{ color: C.dim, textDecorationLine: 'underline' }}>
          Weather data by Open-Meteo.com
        </Text>
        {' · '}
        <Text accessibilityRole="button" onPress={() => setOpen(true)} style={{ color: C.link }}>
          About & data sources ›
        </Text>
      </Text>
      <AboutScreen visible={open} onClose={() => setOpen(false)} />
    </View>
  );
}
