import { useThemeStore } from '@/store/themeStore'

export interface ChartPalette {
  primary: string
  primarySoft: string
  grid: string
  axis: string
  tooltipBg: string
  tooltipBorder: string
  success: string
  warning: string
  danger: string
  info: string
  categorical: string[]
}

const light: ChartPalette = {
  primary: '#ea4a0e',
  primarySoft: 'rgba(234, 74, 14, 0.14)',
  grid: '#eeeeef',
  axis: '#9aa0a6',
  tooltipBg: '#ffffff',
  tooltipBorder: '#e9e9ec',
  success: '#15883f',
  warning: '#b46207',
  danger: '#d1332e',
  info: '#2563eb',
  categorical: ['#ea4a0e', '#2563eb', '#15883f', '#7c3aed', '#b46207', '#db2777'],
}

const dark: ChartPalette = {
  primary: '#ff7a3d',
  primarySoft: 'rgba(255, 122, 61, 0.18)',
  grid: '#232428',
  axis: '#6f7076',
  tooltipBg: '#1c1d21',
  tooltipBorder: '#333438',
  success: '#35c56f',
  warning: '#e2a13a',
  danger: '#f16f6a',
  info: '#6699ff',
  categorical: ['#ff7a3d', '#6699ff', '#35c56f', '#a78bfa', '#e2a13a', '#f472b6'],
}

export function useChartTheme(): ChartPalette {
  const theme = useThemeStore((s) => s.theme)
  return theme === 'dark' ? dark : light
}
