' StartVoiceForge-Tauri.vbs — Hidden launcher for VoiceForge (Tauri)
' Runs "npm run dev" which starts Vite + compiles Rust + launches the app.
' Tauri handles starting the Python backend automatically via sidecar.

Option Explicit

Dim objShell, objFSO, strDir

Set objShell = CreateObject("WScript.Shell")
Set objFSO   = CreateObject("Scripting.FileSystemObject")

strDir = objFSO.GetParentFolderName(WScript.ScriptFullName)

' ── 1. Kill leftover VoiceForge processes from a previous session ──
objShell.Run "taskkill /F /IM VoiceForge.exe /T", 0, True
objShell.Run "cmd /c for /f ""tokens=5"" %a in ('netstat -ano ^| findstr "":5000.*LISTENING""') do taskkill /PID %a /F", 0, True
WScript.Sleep 500

' ── 2. Install node_modules only if missing ──
If Not objFSO.FolderExists(strDir & "\node_modules") Then
  objShell.Run "cmd /c cd /d """ & strDir & """ && npm install", 0, True
End If

' ── 3. Install Python deps only if sentinel is missing or requirements.txt is newer ──
Dim reqPath, sentinelPath
reqPath      = strDir & "\backend\requirements.txt"
sentinelPath = strDir & "\backend\.pip_installed"
If Not objFSO.FileExists(sentinelPath) Then
  objShell.Run "cmd /c cd /d """ & strDir & """ && pip install -r backend\requirements.txt -q && echo.> backend\.pip_installed", 0, True
ElseIf objFSO.GetFile(reqPath).DateLastModified > objFSO.GetFile(sentinelPath).DateLastModified Then
  objShell.Run "cmd /c cd /d """ & strDir & """ && pip install -r backend\requirements.txt -q && copy /y nul backend\.pip_installed > nul", 0, True
End If

' ── 4. Launch Tauri dev (handles Vite + Rust compilation + app launch) ──
'    This blocks until the user closes the app.
objShell.Run "cmd /c cd /d """ & strDir & """ && npm run dev", 0, True

' ── 5. Cleanup when app exits ──
CleanupAll
WScript.Quit 0


' ────────────────────────────────────────────────────────────
'  Targeted cleanup — kills only VoiceForge-related processes
' ────────────────────────────────────────────────────────────
Sub CleanupAll()
    On Error Resume Next
    Dim wmi, procs, proc

    Set wmi = GetObject("winmgmts:\\.\root\cimv2")

    ' Kill the Python backend (only processes running main.py)
    Set procs = wmi.ExecQuery( _
        "SELECT * FROM Win32_Process WHERE Name='python.exe' " & _
        "AND CommandLine LIKE '%main.py%'")
    For Each proc In procs
        proc.Terminate
    Next

    ' Kill leftover Vite node processes
    Set procs = wmi.ExecQuery( _
        "SELECT * FROM Win32_Process WHERE " & _
        "(Name='node.exe' OR Name='cmd.exe') " & _
        "AND CommandLine LIKE '%dev:vite%'")
    For Each proc In procs
        proc.Terminate
    Next

    On Error GoTo 0
End Sub
