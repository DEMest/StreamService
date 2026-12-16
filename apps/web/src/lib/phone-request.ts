import { headers } from 'next/headers';
import { isPhone } from './phone';

export function isPhoneRequest() {
  const request = headers();
  const mobile = request.get('sec-ch-ua-mobile');
  return isPhone(request.get('user-agent') ?? '', mobile === '?1' || mobile === '?0' ? mobile === '?1' : undefined);
}
