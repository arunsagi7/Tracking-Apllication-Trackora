import { lazy } from 'react'

/** Lazy entry point — keeps three.js out of the dashboard's initial bundle. */
export const EmployeeActivityTree = lazy(() => import('./EmployeeActivityTree'))
export { WebGLFallback, hasWebGL } from './WebGLFallback'
export { AppIcon } from './AppIcon'
export { useTreeStore } from './treeStore'
