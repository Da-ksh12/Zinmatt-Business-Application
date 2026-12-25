import { Compass } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { useBasePath } from '@/hooks/useBasePath'

/** An old bookmark or a mistyped address inside a panel. Without this the
 * panel rendered nothing at all. */
export function NotFoundPage() {
  const navigate = useNavigate()
  const basePath = useBasePath()
  return (
    <>
      <Header title="Page not found" />
      <PageContainer>
        <EmptyState icon={Compass} title="There is no page here" description="The address may be old or mistyped." action={<Button onClick={() => navigate(basePath || '/')}>Go to home</Button>} />
      </PageContainer>
    </>
  )
}
