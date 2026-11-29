import { AppTabs } from '@/components/TabBar';

/** Couple sections (spec §2): Home · Search · Saved · Planning · Profile. The bar is in AppChrome. */
export default function CoupleTabs() {
  return <AppTabs tabs={['index', 'explore', 'saved', 'planning', 'profile']} />;
}
