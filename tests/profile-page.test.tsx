// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { DEFAULT_SETTINGS } from '../src/shared/types'
import { LEVEL_TEST_WORDS } from '../src/shared/level-test'

const apiMock = vi.hoisted(() => ({
  authGet: vi.fn(),
  authSet: vi.fn(async () => undefined),
  entitlementGet: vi.fn(async () => null),
  entitlementSet: vi.fn(async () => undefined),
  settingsGet: vi.fn(),
  settingsSet: vi.fn(async (p: unknown) => p)
}))
const authApi = vi.hoisted(() => ({
  fetchAnnounce: vi.fn(async () => ({ text: '' })),
  fetchEntitlement: vi.fn(),
  requestCode: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(async () => undefined),
  redeemCard: vi.fn(),
  submitChannel: vi.fn()
}))
const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock('../src/renderer/src/api', () => ({ api: apiMock }))
vi.mock('../src/shared/auth-api', () => authApi)
vi.mock('../src/renderer/src/lib/account-sync', () => ({ pullPrefsToSettings: vi.fn(async () => {}), schedulePrefsPush: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock, Toaster: () => null }))
import ProfilePage from '../src/renderer/src/pages/ProfilePage'

beforeEach(() => {
  vi.clearAllMocks()
  apiMock.authGet.mockResolvedValue(null)
  apiMock.settingsGet.mockResolvedValue({ ...DEFAULT_SETTINGS })
  authApi.fetchAnnounce.mockResolvedValue({ text: '' })
})
afterEach(cleanup)

async function mount(): Promise<ReturnType<typeof render>> {
  const view = render(<ProfilePage />)
  await act(async () => {})
  return view
}

describe('我的页', () => {
  it('未登录：发送验证码后进入倒计时，开发模式验证码用 Toast 显示', async () => {
    authApi.requestCode.mockResolvedValue({ devCode: '123456' })
    const view = await mount()
    expect(view.queryByRole('region', { name: '会员' })).toBeNull()
    fireEvent.change(view.getByRole('textbox', { name: '邮箱' }), { target: { value: 'a@b.c' } })
    await act(async () => { fireEvent.click(view.getByRole('button', { name: '发送验证码' })) })
    expect(authApi.requestCode).toHaveBeenCalledWith('a@b.c')
    expect(toastMock.success).toHaveBeenCalledWith('验证码已发送（开发模式：123456）', { duration: 20_000 })
    expect((view.getByRole('button', { name: /重发（60s）/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('已登录：账号卡与会员卡分开，显示档位；登出清会话', async () => {
    apiMock.authGet.mockResolvedValue({ email: 'me@x.io', token: 't' })
    authApi.fetchEntitlement.mockResolvedValue({ entitlement: { plan: 'pro_plus', expiresAt: null } })
    const view = await mount()
    const account = view.getByRole('region', { name: '账号' })
    expect(within(account).getByText('me@x.io')).toBeTruthy()
    const member = view.getByRole('region', { name: '会员' })
    expect(within(member).getByText('pro+')).toBeTruthy()
    await act(async () => { fireEvent.click(within(account).getByRole('button', { name: '登出' })) })
    expect(apiMock.authSet).toHaveBeenCalledWith(null)
    expect(apiMock.entitlementSet).toHaveBeenCalledWith(null)
    expect(authApi.logout).toHaveBeenCalledWith('t')
    expect(view.queryByRole('region', { name: '会员' })).toBeNull()
  })

  it('权益获取失败：不再显示加载占位，改为「获取失败」并 Toast 提示', async () => {
    apiMock.authGet.mockResolvedValue({ email: 'me@x.io', token: 't' })
    authApi.fetchEntitlement.mockRejectedValue(new Error('network'))
    const view = await mount()
    const member = view.getByRole('region', { name: '会员' })
    expect(within(member).getByText('获取失败')).toBeTruthy()
    expect(within(member).queryByLabelText('正在获取权益')).toBeNull()
    expect(toastMock.error).toHaveBeenCalled()
  })

  it('免费档不能提交自定义频道，提示升级', async () => {
    apiMock.authGet.mockResolvedValue({ email: 'me@x.io', token: 't' })
    authApi.fetchEntitlement.mockResolvedValue({ entitlement: { plan: 'free', expiresAt: null } })
    const view = await mount()
    expect((view.getByRole('textbox', { name: '频道' }) as HTMLInputElement).disabled).toBe(true)
    expect(view.getByText('pro 及以上可用，兑换卡密升级后即可提交')).toBeTruthy()
  })

  it('水平测试：答完 24 题出结果，应用后写设置并 Toast 提示', async () => {
    const view = await mount()
    fireEvent.click(view.getByRole('button', { name: '开始测试' }))
    const dialog = await view.findByRole('dialog')
    for (let i = 0; i < LEVEL_TEST_WORDS.length; i++) {
      fireEvent.click(within(dialog).getByRole('button', { name: '认识' }))
    }
    expect(dialog.textContent).toContain('你的水平约为')
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '应用到精选推荐' })) })
    expect(apiMock.settingsSet).toHaveBeenCalledWith({ curatedLevel: 'C2' })
    expect(toastMock.success).toHaveBeenCalledWith('已应用到精选推荐：C2')
    expect(view.queryByRole('dialog')).toBeNull()
  })
})
