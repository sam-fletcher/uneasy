// userAgentFixture.ts — test data: user agents of the browsers the push steps are told apart by,
// for push.test.ts, shared/PushHelp.test.ts and the e2e spec profile_push_state. The app imports
// none of it.

import type { Device } from './push';

const phone = (ua: string): Device => ({ ua, touchPoints: 5, standalone: false, brave: false });
const computer = (ua: string): Device => ({ ua, touchPoints: 0, standalone: false, brave: false });
export const installed = (device: Device): Device => ({ ...device, standalone: true });
export const braveOf = (device: Device): Device => ({ ...device, brave: true });

const WEBKIT = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
const BLINK = 'AppleWebKit/537.36 (KHTML, like Gecko)';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K)';

export const IPHONE_SAFARI_26 = phone(`${IPHONE} ${WEBKIT} Version/26.0 Mobile/15E148 Safari/604.1`);
export const IPHONE_SAFARI_18 = phone(`${IPHONE} ${WEBKIT} Version/18.6 Mobile/15E148 Safari/604.1`);
export const IPHONE_CHROME = phone(`${IPHONE} ${WEBKIT} CriOS/140.0.7339.101 Mobile/15E148 Safari/604.1`);
export const IPHONE_FIREFOX = phone(`${IPHONE} ${WEBKIT} FxiOS/143.0 Mobile/15E148 Safari/605.1.15`);
export const IPHONE_EDGE = phone(`${IPHONE} ${WEBKIT} EdgiOS/140.3485.66 Version/26.0 Mobile/15E148 Safari/604.1`);
export const IPHONE_DUCKDUCKGO = phone(`${IPHONE} ${WEBKIT} Version/26.0 Mobile/15E148 Safari/604.1 Ddg/26.0`);
export const IPHONE_IN_APP = phone(`${IPHONE} ${WEBKIT} Mobile/15E148 [FBAN/FBIOS;FBAV/1.0]`);
/** An iPad says it is a Mac; the touch points are what tell. */
export const IPAD_SAFARI = phone(`${MAC} ${WEBKIT} Version/18.6 Safari/605.1.15`);
export const IPAD_FIREFOX = phone(`${MAC} ${WEBKIT} FxiOS/143.0 Mobile/15E148 Safari/605.1.15`);

export const ANDROID_CHROME = phone(`${ANDROID} ${BLINK} Chrome/140.0.0.0 Mobile Safari/537.36`);
export const ANDROID_SAMSUNG = phone(`${ANDROID} ${BLINK} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`);
export const ANDROID_EDGE = phone(`${ANDROID} ${BLINK} Chrome/140.0.0.0 Mobile Safari/537.36 EdgA/140.0.0.0`);
export const ANDROID_OPERA = phone(`${ANDROID} ${BLINK} Chrome/140.0.0.0 Mobile Safari/537.36 OPR/91.0.0.0`);
export const ANDROID_FIREFOX = phone('Mozilla/5.0 (Android 14; Mobile; rv:143.0) Gecko/143.0 Firefox/143.0');

export const MAC_CHROME = computer(`${MAC} ${BLINK} Chrome/140.0.0.0 Safari/537.36`);
export const WINDOWS_EDGE = computer(`${WINDOWS} ${BLINK} Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0`);
export const WINDOWS_FIREFOX = computer(
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0',
);
export const MAC_SAFARI = computer(`${MAC} ${WEBKIT} Version/18.6 Safari/605.1.15`);
/** A page on a Mac that names no browser: nobody has read the user agent of an app added from Safari. */
export const MAC_BARE_WEBKIT = computer(`${MAC} ${WEBKIT}`);
