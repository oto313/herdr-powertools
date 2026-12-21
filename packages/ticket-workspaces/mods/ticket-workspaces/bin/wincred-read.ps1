# wincred-read.ps1 [-User] <target> [<target> ...]: prints the secret of the first generic credential found in the
# Windows Credential Manager (no newline), or with -User its account name. Exits 1 when none of the targets exists.
param([switch]$User, [Parameter(ValueFromRemainingArguments = $true)][string[]]$Targets)
$ErrorActionPreference = 'Stop'

Add-Type -Namespace WinCred -Name Native -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct CREDENTIAL {
  public uint Flags; public uint Type; public string TargetName; public string Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
  public uint CredentialBlobSize; public IntPtr CredentialBlob; public uint Persist;
  public uint AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
}
[DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredRead(string target, uint type, uint flags, out IntPtr cred);
[DllImport("advapi32.dll")]
public static extern void CredFree(IntPtr cred);
'@

foreach ($t in $Targets) {
  if (-not $t) { continue }
  $p = [IntPtr]::Zero
  if (-not [WinCred.Native]::CredRead($t, 1, 0, [ref]$p)) { continue }   # 1 = CRED_TYPE_GENERIC
  try {
    $c = [Runtime.InteropServices.Marshal]::PtrToStructure($p, [type][WinCred.Native+CREDENTIAL])
    if ($User) { if ($c.UserName) { [Console]::Out.Write($c.UserName); exit 0 } else { continue } }
    $n = [int]$c.CredentialBlobSize
    if ($n -le 0) { continue }
    $bytes = New-Object byte[] $n
    [Runtime.InteropServices.Marshal]::Copy($c.CredentialBlob, $bytes, 0, $n)
    # Credential Manager UI and cmdkey store UTF-16LE; some tools store UTF-8.
    $utf16 = ($n % 2 -eq 0) -and ($n -ge 2) -and ($bytes[1] -eq 0)
    $s = if ($utf16) { [Text.Encoding]::Unicode.GetString($bytes) } else { [Text.Encoding]::UTF8.GetString($bytes) }
    [Console]::Out.Write($s.Trim())
    exit 0
  } finally { [WinCred.Native]::CredFree($p) }
}
exit 1
