import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { getRegisterForOrder } from '@/modules/register/server/query';
import { RegisterView, registerTitle } from '@/modules/register/ui/RegisterView';

export const metadata = { title: 'Planning register · Ceebuild' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const order = await prisma.order.findUnique({ where: { id: n }, select: { id: true, poNumber: true } });
  if (!order) notFound();
  const data = await getRegisterForOrder(order.id);
  return <RegisterView data={data} title={registerTitle(order.poNumber, data)} orderLink={{ id: order.id, po: order.poNumber }} />;
}
