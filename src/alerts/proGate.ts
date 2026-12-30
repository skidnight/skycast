// Gate for SkyCast Pro features used by alerts.
// TODO(pro): wire this to the RevenueCat "pro" entitlement once the paywall exists
// (e.g. Purchases.getCustomerInfo() -> customerInfo.entitlements.active.pro). It's called from the
// background task, so keep it fast and offline-tolerant (use the SDK's cached CustomerInfo).
export async function canSendForecastChangeAlerts(): Promise<boolean> {
  return true;
}
