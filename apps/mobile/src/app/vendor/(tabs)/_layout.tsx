import { AppTabs } from '@/components/TabBar';

/**
 * Vendor sections (spec §2): Dashboard · Calendar · Clients · Messages · Business. The bar is
 * in AppChrome. Loading / onboarding redirects are handled once in ../_layout.tsx (VendorGate).
 */
export default function VendorTabs() {
  return <AppTabs tabs={['index', 'calendar', 'leads', 'messages', 'business']} />;
}
