import { Redirect } from 'expo-router';

/** Statistics are now part of "income and numbers" (/vendor/finance). Old links land there. */
export default function Stats() {
  return <Redirect href="/vendor/finance" />;
}
