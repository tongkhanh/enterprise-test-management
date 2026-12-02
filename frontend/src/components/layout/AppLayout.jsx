import { Outlet } from 'react-router-dom'
import { useState } from 'react'
import Sidebar from './Sidebar'
import Header from './Header'
import { cn } from '@/lib/utils'

export default function AppLayout() {
  const [menu, setMenu] = useState(false)
  const [collapsed, setCollapsed] = useState(false)

  return <div className="app-mesh min-h-screen">
    <Sidebar open={menu} onClose={() => setMenu(false)} collapsed={collapsed} onCollapse={() => setCollapsed(!collapsed)} />
    <div className={cn('relative min-h-screen transition-[margin] duration-300', collapsed ? 'lg:ml-[68px]' : 'lg:ml-[236px]')}>
      <Header onMenu={() => setMenu(true)} />
      <main className="relative z-10 mx-auto w-full max-w-[1680px] p-4 sm:p-5 lg:p-6"><Outlet /></main>
    </div>
  </div>
}
