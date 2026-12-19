import { isPhoneRequest } from '@/lib/phone-request';
import { OrganizationCatalog } from '@/components/OrganizationCatalog';

export default function OrganizationsPage() {
  return <OrganizationCatalog phone={isPhoneRequest()} />;
}
