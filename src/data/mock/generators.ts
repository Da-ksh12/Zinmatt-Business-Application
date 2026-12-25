// Deterministic pseudo-random helpers so the mock dataset is stable across
// reloads (no hydration mismatches, same "demo story" every time).

let seed = 42
export function rand(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return seed / 0x7fffffff
}

export function randInt(min: number, max: number): number {
  return Math.floor(rand() * (max - min + 1)) + min
}

export function pick<T>(arr: T[]): T {
  return arr[randInt(0, arr.length - 1)]
}

export function daysFromNow(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

export const FIRST_NAMES = [
  'Rahul', 'Priya', 'Karan', 'Sunita', 'Neha', 'Vikram', 'Aman', 'Deepika',
  'Pooja', 'Anjali', 'Rohit', 'Vikash', 'Manish', 'Sneha', 'Arjun', 'Kavita',
  'Rajesh', 'Meera', 'Sanjay', 'Divya', 'Ankit', 'Ritu', 'Nikhil', 'Shreya',
  'Varun', 'Pallavi', 'Suresh', 'Anita', 'Gaurav', 'Swati', 'Abhishek', 'Nisha',
  'Yash', 'Preeti', 'Naveen', 'Komal', 'Siddharth', 'Isha', 'Tarun', 'Rekha',
]

export const LAST_NAMES = [
  'Sharma', 'Verma', 'Malhotra', 'Yadav', 'Singh', 'Patel', 'Gupta', 'Nair',
  'Agarwal', 'Mehta', 'Kumar', 'Tiwari', 'Reddy', 'Joshi', 'Chopra', 'Kapoor',
  'Bansal', 'Iyer', 'Menon', 'Rao', 'Saxena', 'Mishra', 'Pandey', 'Chauhan',
  'Bhatt', 'Desai', 'Shah', 'Khanna', 'Arora', 'Sinha',
]

export const LEAD_SOURCES = ['Facebook Ad', 'Google Ad', 'Instagram', 'YouTube', 'WhatsApp', 'Referral', 'Organic']
export const CAMPAIGNS = ['Oct_DM_Pro', 'Oct_YT_DM', 'Nov_FB_Basic', 'Nov_IG_Premium', 'Referral_Q4']

export function randomPhone(): string {
  return `+91 ${randInt(70000, 99999)} ${randInt(10000, 99999)}`
}

export function randomEmail(first: string, last: string): string {
  const domain = pick(['gmail.com', 'yahoo.com', 'outlook.com'])
  return `${first.toLowerCase()}.${last.toLowerCase()}${randInt(1, 99)}@${domain}`
}

export function randomName(): { first: string; last: string; full: string } {
  const first = pick(FIRST_NAMES)
  const last = pick(LAST_NAMES)
  return { first, last, full: `${first} ${last}` }
}

const AVATAR_COLORS = ['#EA4A0E', '#2563EB', '#15883F', '#B46207', '#7C3AED', '#DB2777', '#0891B2']
export function randomAvatarColor(): string {
  return pick(AVATAR_COLORS)
}
