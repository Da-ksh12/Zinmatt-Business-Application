import type { ActivityEvent } from '@/data/types'
import { daysFromNow } from './generators'

export const activityLog: ActivityEvent[] = [
  { id: 'act-1', actorId: 'a-vikram', actorName: 'Vikram Patel', action: 'payment_recorded', entityType: 'payment', entityName: 'Neha Singh', timestamp: `${daysFromNow(0)}T09:12:00`, detail: '₹8,000 received via UPI' },
  { id: 'act-2', actorId: 'a-vikram', actorName: 'Vikram Patel', action: 'student_converted', entityType: 'student', entityName: 'Neha Singh', timestamp: `${daysFromNow(0)}T09:10:00`, detail: 'Converted from Night Session — Pro' },
  { id: 'act-3', actorId: 'a-sunita', actorName: 'Sunita Yadav', action: 'lead_status_changed', entityType: 'lead', entityName: 'Rohit Sinha', timestamp: `${daysFromNow(0)}T08:45:00`, detail: 'Status changed to Interested' },
  { id: 'act-4', actorId: 'a-rohit', actorName: 'Rohit Kumar', action: 'follow_up_scheduled', entityType: 'follow_up', entityName: 'Kavita Rao', timestamp: `${daysFromNow(-1)}T17:20:00`, detail: 'Scheduled for tomorrow 11:00 AM' },
  { id: 'act-5', actorId: 'a-admin-priya', actorName: 'Priya Kapoor', action: 'warning_issued', entityType: 'associate', entityName: 'Manish Tiwari', timestamp: `${daysFromNow(-1)}T15:00:00`, detail: 'Low conversion rate over last 30 days' },
  { id: 'act-6', actorId: 'a-anjali', actorName: 'Anjali Mehta', action: 'payment_recorded', entityType: 'payment', entityName: 'Suresh Bansal', timestamp: `${daysFromNow(-1)}T13:40:00`, detail: '₹19,000 received via NEFT' },
  { id: 'act-7', actorId: 'a-deepika', actorName: 'Deepika Nair', action: 'webinar_created', entityType: 'webinar', entityName: 'Lunch & Launch', timestamp: `${daysFromNow(-2)}T11:15:00`, detail: 'Scheduled for 2 Nov, 1:00 PM' },
  { id: 'act-8', actorId: 'a-vikram', actorName: 'Vikram Patel', action: 'emi_updated', entityType: 'student', entityName: 'Rahul Sharma', timestamp: `${daysFromNow(-2)}T10:05:00`, detail: 'Payment 1 of 3 marked paid' },
  { id: 'act-9', actorId: 'a-sanjay', actorName: 'Sanjay Reddy', action: 'lead_created', entityType: 'lead', entityName: 'Naveen Chauhan', timestamp: `${daysFromNow(-3)}T09:30:00`, detail: 'Imported via CSV — Nov_FB_Basic' },
  { id: 'act-10', actorId: 'a-admin-priya', actorName: 'Priya Kapoor', action: 'associate_deactivated', entityType: 'associate', entityName: 'Sanjay Reddy', timestamp: `${daysFromNow(-4)}T16:45:00`, detail: 'Inactive for 21+ days' },
  { id: 'act-11', actorId: 'a-rohit', actorName: 'Rohit Kumar', action: 'student_converted', entityType: 'student', entityName: 'Ankit Bhatt', timestamp: `${daysFromNow(-4)}T12:00:00`, detail: 'Converted from Morning Mastery Batch' },
  { id: 'act-12', actorId: 'a-vikram', actorName: 'Vikram Patel', action: 'lead_status_changed', entityType: 'lead', entityName: 'Priya Verma', timestamp: `${daysFromNow(-5)}T14:20:00`, detail: 'Status changed to Payment Pending' },
  { id: 'act-13', actorId: 'a-sunita', actorName: 'Sunita Yadav', action: 'payment_recorded', entityType: 'payment', entityName: 'Gaurav Desai', timestamp: `${daysFromNow(-5)}T11:10:00`, detail: '₹29,000 received via Card' },
  { id: 'act-14', actorId: 'a-admin-priya', actorName: 'Priya Kapoor', action: 'associate_activated', entityType: 'associate', entityName: 'Deepika Nair', timestamp: `${daysFromNow(-9)}T09:00:00`, detail: 'Reinstated after review' },
  { id: 'act-15', actorId: 'a-anjali', actorName: 'Anjali Mehta', action: 'webinar_created', entityType: 'webinar', entityName: 'Weekend Warrior Batch', timestamp: `${daysFromNow(-10)}T10:30:00`, detail: 'Scheduled for 19 Oct, 11:00 AM' },
]
