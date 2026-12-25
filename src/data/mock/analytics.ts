import type { FunnelStage, RevenuePoint } from '@/data/types'

export const revenueTrend: RevenuePoint[] = [
  { label: 'Apr', revenue: 135000 },
  { label: 'May', revenue: 162000 },
  { label: 'Jun', revenue: 148000 },
  { label: 'Jul', revenue: 198000 },
  { label: 'Aug', revenue: 171000 },
  { label: 'Sep', revenue: 205000 },
  { label: 'Oct', revenue: 240000 },
]

export const salesFunnel: FunnelStage[] = [
  { label: 'Leads', value: 127 },
  { label: 'Webinar', value: 98 },
  { label: 'Called', value: 84 },
  { label: 'Interested', value: 52 },
  { label: 'Payment', value: 38 },
  { label: 'Student', value: 34 },
]

export const webinarBatchRevenue = [
  { label: 'Morning Batch', revenue: 120000 },
  { label: 'Evening Batch', revenue: 210000 },
  { label: 'Night Batch', revenue: 180000 },
]
