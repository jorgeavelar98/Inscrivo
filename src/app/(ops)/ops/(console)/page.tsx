export const dynamic = 'force-dynamic'

import { requireOperator } from '@/lib/operator-auth'
import { OPS_HOME } from '@/lib/operator-access'
import { getClients } from '@/lib/clients-server'
import ClientsClient from './ClientsClient'

export default async function OperatorPage() {
  await requireOperator(OPS_HOME)
  return <ClientsClient clients={await getClients()} />
}
