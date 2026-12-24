import { CompanyProject } from '@/components/company-work';

export const metadata = { title: 'Project' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <CompanyProject id={(await params).id} />; }
