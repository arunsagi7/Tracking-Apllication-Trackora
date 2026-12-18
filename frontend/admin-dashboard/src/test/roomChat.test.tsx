import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RoomChatSidebar } from '@/components/virtualOffice/RoomChatSidebar'

const base = { id: '1', room_id: 'r', sender_user_id: 'u', recipient_user_id: null, is_direct: false, created_at: new Date().toISOString() }
const show = (text: string) => {
  const { container } = render(
    <RoomChatSidebar roomName="r" messages={[{ ...base, sender_name: 'x', text } as never]} sending={false}
      onSendMessage={async () => {}} onClose={() => {}} onEnableNotifications={() => {}} onPreviewImage={() => {}} />,
  )
  return container
}

describe('Room chat message rendering', () => {
  it('never injects markup from a message (XSS)', () => {
    const c = show('hi <img src=x onerror="alert(1)"> <script>alert(2)</script>')
    // Dangerous markup is sanitized away entirely (no handlers, no injected <img>, no <script>);
    // the avatar <img> is the component's own and has no onerror.
    expect(c.querySelector('[onerror]')).toBeNull()
    expect(c.querySelector('img[src="x"]')).toBeNull()
    expect(c.querySelector('script')).toBeNull()
    // The benign text survives, and nothing executable from the message remains in the DOM.
    expect(c.textContent).toContain('hi')
  })

  it('still formats safe markdown and links', () => {
    const c = show('**bold** and https://example.com')
    expect(c.querySelector('b')?.textContent).toBe('bold')
    const a = c.querySelector('a')
    expect(a?.getAttribute('href')).toBe('https://example.com')
    expect(a?.getAttribute('rel')).toContain('noopener')
  })

  it('a link label cannot smuggle an event handler', () => {
    const c = show('[click"onmouseover="alert(1)](https://example.com)')
    const a = c.querySelector('a')
    expect(a?.getAttribute('onmouseover')).toBeNull()
  })
})
