"""The monitoring policy employees must accept before the desktop app records anything.

Bump ``POLICY_VERSION`` whenever the text changes: every employee then has to accept again.
The wording is deliberately specific about what is and is NOT collected.
"""

import re

POLICY_VERSION = "2026-12-v8"  # v8: idle after 3 min; idle-as-work needs a reason and admin approval (v7: website domains)
POLICY_TITLE = "Trackora work-activity monitoring policy"
POLICY_SUMMARY = (
    "While you are clocked in, the Trackora desktop app records which application is in the foreground, "
    "the website domain (for example 'mail.google.com') when that application is a web browser, "
    "and whether you are active or idle. This information is shown to your administrators and managers "
    "to understand work time. If your organization has turned on automatic clock-in, the app clocks you "
    "in automatically when you open it, once you are signed in and have accepted this policy, and "
    "recording begins at that point rather than when you press a button. You can still take a break or "
    "clock out at any time, and a clock-out keeps you clocked out, with nothing recorded, for the rest of "
    "that day in your organization's time zone. Nothing is recorded outside a work session, during a "
    "break, or before you sign in and accept this policy."
)
POLICY_COLLECTED = [
    "The name of the application in the foreground (for example 'chrome' or 'excel') and its process number.",
    "Once per application: the icon and product name built into its program file (for example 'Google Chrome'), so the dashboard can show it. This describes the application, not you.",
    "When you switched to and away from each application, and how long you used it.",
    "When the foreground application is a web browser (Chrome, Edge, Firefox, Brave or Opera): the domain of the website in the active tab, for example 'mail.google.com' or 'github.com'. Only the domain is kept, never the rest of the address, the page title or what is on the page.",
    "Whether you were active or idle, and when that changed. You are counted as idle only after about 3 minutes without a key press, mouse click or scroll — moving the mouse pointer alone does not count as activity — and only after a 30-second on-screen countdown that a key press, click or scroll cancels.",
    "When you return from idle, Trackora shows how long you were away and asks whether you were working. If you say yes and give a reason (for example a meeting or a phone call), your administrator or your department's manager approves or rejects it: only approved time is counted as work, rejected time stays idle. Idle time is never counted as work automatically, and your request and their decision are recorded.",
]
POLICY_NOT_COLLECTED = [
    "Keystrokes, passwords or anything you type.",
    "Screenshots or screen recordings. Trackora never records or stores your screen.",
    "Your screen outside a work session, during a break, or after clock-out or sign-out. A live view is always shown to you with a red notice that you can stop.",
    "Window titles, page titles, full web addresses (the page path, search terms or anything after the domain), document names or document contents.",
    "Clipboard contents, messages or emails.",
    "Anything while you are not clocked in or while you are on a break.",
]
POLICY_PURPOSES = [
    "Show how work time is spent across applications.",
    "Show idle and active time within a work session.",
    "Show which websites work time in a browser is spent on, by domain.",
]
POLICY_SCREEN_SHARING = [
    "While you are clocked in and not on a break, an administrator of your organization, or your own department's "
    "manager, can view your screen live without asking you first.",
    "Every time, a red notice on your screen shows who is viewing and the reason they gave, and you can end it "
    "with Stop Sharing.",
    "They can also send you a request instead, which you can approve or decline.",
    "Viewing stops immediately when you stop it, take a break, clock out or sign out.",
    "The live view is not recorded or saved. Trackora keeps only a log of who viewed, the reason, and when it started and ended.",
]


# ---- Version 4: organizations that authorized admin-direct live monitoring -------------------------------
#
# Shown ONLY to employees of an organization whose SUPER_ADMIN recorded a live-monitoring authorization
# (see app/services/live_monitoring.py). Every other organization keeps version 3 above, with per-request consent.
# DRAFT WORDING: it must be approved by the organization's legal review before an authorization is recorded.

DIRECT_POLICY_VERSION = "2026-12-v8d"  # v8: idle after 3 min + approval workflow (v7: website domains in browsers)
DIRECT_POLICY_TITLE = "Trackora work-activity and live screen monitoring policy"
DIRECT_POLICY_SUMMARY = (
    "While you are clocked in, the Trackora desktop app records which application is in the foreground, the website "
    "domain when that application is a web browser, and whether you are active or idle. Your organization has also authorized live screen viewing: during your work session, an "
    "authorized administrator, or your own department's manager, can view your screen live without asking you first "
    "each time. You always see when this happens and you can always stop it. Nothing is recorded outside a work "
    "session, during a break, or before you sign in and accept this policy."
)
DIRECT_POLICY_COLLECTED = [
    *POLICY_COLLECTED,
    "During live screen viewing only: a live picture of one screen, sent directly to the viewer and not stored.",
]
DIRECT_POLICY_NOT_COLLECTED = [
    "Keystrokes, passwords or anything you type.",
    "Screenshots or screen recordings. The live view is never recorded or saved, by Trackora or by the viewer's browser.",
    "Your screen outside a work session, during a break, after clock-out or sign-out.",
    "Your screen without the red indicator showing on your screen.",
    "Sound from your computer or microphone, or your camera.",
    "Window titles, page titles, full web addresses (the page path, search terms or anything after the domain), document names or document contents (except what is visible during a live view).",
    "Clipboard contents, messages or emails (except what is visible during a live view).",
]
DIRECT_POLICY_PURPOSES = [
    *POLICY_PURPOSES,
    "Live screen viewing, for a specific work reason that the viewer must write down each time "
    "(for example support, supervision of a task, or investigating a reported security incident).",
]


def direct_policy_live_monitoring(notice_days: int) -> list[str]:
    return [
        "Who can view: administrators of your organization, and the manager of your own department. Nobody else, "
        "and nobody from another organization.",
        "When: only while you are clocked in and not on a break, and only while the Trackora desktop app is running and "
        "signed in. A live view lasts at most the time your organization configured, and ends automatically.",
        "How you know: a red panel appears on your screen for the whole time, showing who is viewing and the reason "
        "they gave. Windows also shows its own capture border. Trackora never hides either.",
        "Your control: the red panel always has a Stop Sharing button. Stopping is your right; it is logged like every "
        "other event, but it does not count against you.",
        "Live viewing ends immediately when you stop it, the viewer stops, you start a break, clock out or sign out, "
        "your sign-in expires, your connection is lost, or your organization withdraws its authorization.",
        f"This takes effect no earlier than {notice_days} days after your organization published this notice, and "
        "only after you accepted this version of the policy. Until then you are asked to approve each request.",
    ]


def direct_policy_audit(retention_days: int) -> list[str]:
    return [
        "Every live view is logged: who viewed, whose screen, the organization and department, the reason given, the "
        "authorization and policy version it relied on, when it started and ended, and why it ended.",
        "The log contains no picture of your screen.",
        f"These log entries are kept for {retention_days} days and then deleted.",
        "Only administrators of your organization can read the log.",
    ]


DIRECT_POLICY_RIGHTS = [
    "You can ask your organization's administrator or HR for the log entries about you.",
    "You can raise a concern or complaint about a live view through your organization's HR or grievance procedure, "
    "and, where it applies, with the data-protection authority of your country.",
    "Using Stop Sharing, raising a concern or making a complaint must not lead to any disadvantage for you.",
]
DIRECT_POLICY_SENSITIVE = [
    "Please keep personal matters (banking, health, private messages) off your work screen during work time; "
    "if something private is on screen when a live view starts, click Stop Sharing.",
    "Viewers must not copy, photograph or share what they see, and must only use it for the reason they gave.",
    "Information seen during a live view is handled under your organization's confidentiality and data-protection rules.",
]


# Policy versions whose wording discloses website-domain recording. The server stores a domain only for an employee
# whose accepted policy is one of these, and tells the desktop app not to read browsers otherwise (fail closed).
WEBSITE_TRACKING_VERSIONS = frozenset({POLICY_VERSION, DIRECT_POLICY_VERSION})


# ---- Screenshots: organizations listed in SCREENSHOT_ORG_SLUGS ---------------------------------------------
#
# The version is the base version plus the interval and retention (for example "2026-12-v8-s10m30d"), so an
# acceptance of a policy that says "no screenshots", or of different numbers, never covers screenshots.
# DRAFT WORDING: have it approved by the organization's legal review before switching it on.

_SCREENSHOT_MARK = "-s"


def with_screenshots(version: str, interval_minutes: int, retention_days: int) -> str:
    return f"{version}{_SCREENSHOT_MARK}{interval_minutes}m{retention_days}d"


def base_version(version: str) -> str:
    return re.split(r"-[sr]\d", version, maxsplit=1)[0]


def covers_screenshots(version: str) -> bool:
    return _SCREENSHOT_MARK in version


SCREENSHOT_NOT_COLLECTED = [
    "Keystrokes, or passwords as you type them. Anything visible on your screen can appear in a screenshot.",
    "Continuous video of your screen. A live view is never recorded or saved.",
    "Screenshots outside a work session, during a break, or after clock-out or sign-out.",
    "Window titles, page titles or full web addresses as data (they can be visible in a screenshot).",
    "Sound from your computer or microphone, or your camera.",
    "Anything while you are not clocked in or while you are on a break.",
]


def screenshot_summary(interval_minutes: int) -> str:
    return (f" Trackora also takes a screenshot of your screen about every {interval_minutes} minutes while you are "
            "clocked in and not on a break.")


def screenshot_collected(interval_minutes: int) -> str:
    return (f"A screenshot of your screen about every {interval_minutes} minutes while you are clocked in and not on a "
            "break. It shows whatever is visible at that moment, which can include documents, messages or personal "
            "information. The desktop app shows that screenshots are on.")


def screenshot_retention(retention_days: int) -> list[str]:
    return [
        "Screenshots are encrypted and stored with a cloud storage provider chosen by the operator of Trackora.",
        "Only administrators of your organization can open a screenshot, and each time one is opened it is logged.",
        f"Screenshots are deleted after {retention_days} days.",
    ]


SCREENSHOT_SENSITIVE = [
    "Please keep personal matters (banking, health, private messages) off your work screen during work time, or take "
    "a break first: nothing is captured on a break.",
]


# ---- Screen recording: organizations listed in RECORDING_ORG_SLUGS -------------------------------------------
#
# The version gets the retention appended (for example "2026-12-v8-r7d"), so an acceptance of a policy that says
# "never records your screen" never covers recording.
# DRAFT WORDING: have it approved by the organization's legal review before switching it on.

_RECORDING_MARK = re.compile(r"-r\d+d$")


def with_recording(version: str, retention_days: int) -> str:
    return f"{version}-r{retention_days}d"


def covers_recording(version: str) -> bool:
    return _RECORDING_MARK.search(version) is not None


def without_recording(version: str) -> str:
    return _RECORDING_MARK.sub("", version)


RECORDING_SUMMARY = (" Trackora also records a video of your main screen for the whole time you are clocked in and not "
                     "on a break.")
RECORDING_COLLECTED = (
    "A continuous video of your main screen (without sound) while you are clocked in and not on a break. It shows "
    "whatever is visible, which can include documents, messages or personal information, also during a live view. A "
    "'Recording' badge stays on your screen the whole time; if the badge cannot be shown, nothing is recorded.")
RECORDING_NOT_COLLECTED = [
    "Keystrokes, or passwords as you type them. Anything visible on your screen can appear in the recording.",
    "Your screen outside a work session, during a break, or after clock-out or sign-out.",
    "Sound from your computer or microphone, or your camera.",
    "Window titles, page titles or full web addresses as data (they can be visible in the recording).",
    "Anything while you are not clocked in or while you are on a break.",
]
RECORDING_LIVE_VIEW_LINE = (
    "A live view creates no separate recording, but the recording of your work session continues while it lasts. "
    "Trackora also keeps a log of who viewed, the reason, and when it started and ended.")


def recording_retention(retention_days: int) -> list[str]:
    return [
        "Recordings are encrypted on your computer and stored with a cloud storage provider chosen by the operator of Trackora.",
        "Only administrators of your organization can play a recording, and each time one is opened it is logged.",
        f"Recordings are deleted after {retention_days} days.",
    ]


RECORDING_SENSITIVE = [
    "Please keep personal matters (banking, health, private messages) off your work screen during work time, or take "
    "a break first: nothing is recorded on a break.",
]
