import { useRef, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { BrowserIcon } from "@phosphor-icons/react/dist/csr/Browser"
import { PlugsConnectedIcon } from "@phosphor-icons/react/dist/csr/PlugsConnected"
import { ShareNetworkIcon } from "@phosphor-icons/react/dist/csr/ShareNetwork"
import { SignOutIcon } from "@phosphor-icons/react/dist/csr/SignOut"
import { SpinnerIcon } from "@phosphor-icons/react/dist/csr/Spinner"
import { UserCircleIcon } from "@phosphor-icons/react/dist/csr/UserCircle"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useAuthSession } from "@/lib/markx/hooks"
import { signOut } from "@/lib/markx/auth-actions"
import { EXTENSION_DOWNLOAD_URL } from "@/lib/site-meta"

/**
 * Account menu shown in the header when the user is signed in.
 */
export function AccountMenu() {
  const navigate = useNavigate()
  const { user, isPending } = useAuthSession()
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const signingOutRef = useRef(false)

  if (isPending || !user) return null

  async function handleSignOut() {
    signingOutRef.current = true
    setSigningOut(true)
    try {
      await signOut()
      await navigate({ to: "/" })
      toast.success("Signed out. You're now in guest mode.")
      setOpen(false)
    } catch {
      toast.error("Failed to sign out. Please try again.")
    } finally {
      signingOutRef.current = false
      setSigningOut(false)
    }
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (signingOutRef.current) return
        setOpen(next)
      }}
    >
      <DropdownMenuTrigger
        aria-label="Account"
        className="flex items-center rounded-md p-1.5 text-muted-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out-strong)] outline-none hover:bg-black/[0.04] focus-visible:ring-2 focus-visible:ring-black/10 active:scale-[0.96]"
      >
        <UserCircleIcon className="size-5" weight="regular" />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="min-w-56">
        <div className="px-3 py-2.5">
          <div className="text-xs text-muted-foreground">Signed in as</div>
          <div className="truncate text-sm font-medium">{user.email}</div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => {
            void navigate({ to: "/shared" })
            setOpen(false)
          }}
        >
          <ShareNetworkIcon weight="regular" />
          Shared with me
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            void navigate({ to: "/connect" })
            setOpen(false)
          }}
        >
          <PlugsConnectedIcon weight="regular" />
          Connect AI apps
        </DropdownMenuItem>
        <DropdownMenuItem
          render={
            <a href={EXTENSION_DOWNLOAD_URL} target="_blank" rel="noreferrer" />
          }
        >
          <BrowserIcon weight="regular" />
          Download Chrome extension
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={signingOut}
          onClick={() => void handleSignOut()}
        >
          {signingOut ? (
            <SpinnerIcon className="animate-spin" weight="regular" />
          ) : (
            <SignOutIcon weight="regular" />
          )}
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
