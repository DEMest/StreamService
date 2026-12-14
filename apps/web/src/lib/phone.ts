// Safari и Firefox могут не прислать Client Hints. У iPad тоже встречается Mobile.
export function isPhone(agent: string, mobile?: boolean) {
  return mobile ?? /\b(iPhone|iPod|Windows Phone)\b|\bAndroid\b.*\bMobile\b/i.test(agent);
}

export function isPhoneBrowser() {
  if (typeof navigator === 'undefined') return false;
  const hints = (navigator as Navigator & { userAgentData?: { mobile: boolean } }).userAgentData;
  return isPhone(navigator.userAgent, hints?.mobile);
}
