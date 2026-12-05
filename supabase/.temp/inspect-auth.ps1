Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class SupabaseCredential {
[DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
[DllImport("advapi32.dll")] public static extern void CredFree(IntPtr credential);
[StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct Credential {public int Flags;public int Type;public string TargetName;public string Comment;public long LastWritten;public int Size;public IntPtr Blob;public int Persist;public int Count;public IntPtr Attributes;public string Alias;public string User;}
}
"@
$credentialPointer=[IntPtr]::Zero
if (-not [SupabaseCredential]::CredRead('Supabase CLI:supabase',1,0,[ref]$credentialPointer)) { throw 'Supabase CLI credential unavailable' }
try {
$credential=[Runtime.InteropServices.Marshal]::PtrToStructure($credentialPointer,[type][SupabaseCredential+Credential])
$credentialBytes=New-Object byte[] $credential.Size
[Runtime.InteropServices.Marshal]::Copy($credential.Blob,$credentialBytes,0,$credential.Size)
$apiToken=[Text.Encoding]::UTF8.GetString($credentialBytes).Trim([char]0)
if (-not $apiToken.StartsWith('sbp_')) { $apiToken=[Text.Encoding]::Unicode.GetString($credentialBytes).Trim([char]0) }
$headers=@{Authorization="Bearer $apiToken"}
$endpoint='https://api.supabase.com/v1/projects/yiwgytmpfgucyfzipldq/config/auth/third-party-auth'
$result=Invoke-RestMethod -Uri $endpoint -Headers $headers
$result | ConvertTo-Json -Depth 6
} finally { [SupabaseCredential]::CredFree($credentialPointer); $apiToken=$null; $headers=$null }
