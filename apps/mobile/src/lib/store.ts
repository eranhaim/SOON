import { Platform } from 'react-native';

/**
 * App Store 3.1.1 / Google Play payments policy: digital purchases inside a store app must use
 * the store's own billing. SOON's paid plans, the animated wedding site and guest gifts are paid
 * on the website only; the iPhone / Android apps show the status without a purchase button and
 * without pointing to an outside payment.
 */
export const PAYMENTS_IN_APP = Platform.OS === 'web';
