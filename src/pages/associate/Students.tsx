import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Button } from '@/components/ui/Button'
import { EnrollStudentModal } from '@/components/domain/EnrollStudentModal'
import { EnrolledStudentsList } from '@/components/domain/list/EnrolledStudentsList'
import { canSeeHierarchyFilters } from '@/components/domain/list/usePagedList'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useBasePath } from '@/hooks/useBasePath'

/** Students for every role that manages them. Opens straight onto the list
 * of students the caller is authorized to see (RLS scopes it); search and
 * filters refine it, and a row opens the Student Profile. Enrolling is an
 * associate or franchise action -- Finance and Tools never enroll here. */
export function StudentsPage() {
  const orgRole = useOrgRole()
  const basePath = useBasePath()
  const [enrollOpen, setEnrollOpen] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)
  const isAssociate = orgRole === 'associate'
  const isHierarchyRole = canSeeHierarchyFilters(orgRole)
  // Associates enroll from a received payment (under Payments), never by hand.
  const canEnroll = isHierarchyRole && !isAssociate

  return (
    <>
      <Header
        title="Students"
        subtitle={isAssociate ? 'To enroll a new student, open Payments and choose the payment' : isHierarchyRole ? 'Across your authorized franchise hierarchy' : undefined}
        actions={
          canEnroll ? (
            <Button onClick={() => setEnrollOpen(true)}>
              <UserPlus className="size-4" /> Enroll Student
            </Button>
          ) : undefined
        }
      />
      <PageContainer className="space-y-5">
        <EnrolledStudentsList
          showHierarchy={isHierarchyRole || orgRole === 'finance'}
          showAssociate={!isAssociate}
          rowBasePath={basePath}
          refreshToken={refreshToken}
        />
      </PageContainer>

      <EnrollStudentModal open={enrollOpen} onClose={() => setEnrollOpen(false)} onEnrolled={() => setRefreshToken((t) => t + 1)} />
    </>
  )
}
