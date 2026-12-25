import { Construction } from 'lucide-react'
import { Header } from './Header'
import { PageContainer } from './PageContainer'
import { EmptyState } from '@/components/ui/EmptyState'

export function PagePlaceholder({ title, phase }: { title: string; phase: string }) {
  return (
    <>
      <Header title={title} />
      <PageContainer>
        <EmptyState
          icon={Construction}
          title={`${title} is being built`}
          description={`This screen lands in the "${phase}" pass. The navigation, layout shell and design system around it are already wired up.`}
        />
      </PageContainer>
    </>
  )
}
