' StartVoiceForge.vbs — Hidden launcher for VoiceForge
' Starts Vite dev server, builds Electron, launches the app.
' Electron handles starting the Python backend automatically.

Option Explicit

Dim objShell, objFSO, strDir, buildResult

Set objShell = CreateObject("WScript.Shell")
Set objFSO   = CreateObject("Scripting.FileSystemObject")

strDir = objFSO.GetParentFolderName(WScript.ScriptFullName)

' ── 1. Kill leftover electron processes from a previous session ──
objShell.Run "taskkill /F /IM electron.exe /T", 0, True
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

' ── 4. Start Vite dev server (hidden, don't wait) ──
objShell.Run "cmd /c cd /d """ & strDir & """ && npm run dev:vite", 0, False

' ── 5. Poll until Vite is ready (HTTP check, max 60 s) ──
Dim viteReady, attempts
viteReady = False
attempts  = 0

Do While Not viteReady And attempts < 30
    WScript.Sleep 2000
    attempts = attempts + 1
    On Error Resume Next
    Dim http
    Set http = CreateObject("WinHttp.WinHttpRequest.5.1")
    http.SetTimeouts 2000, 2000, 2000, 2000
    http.Open "GET", "http://localhost:5000", False
    http.Send
    If Err.Number = 0 Then
        If http.Status = 200 Then viteReady = True
    End If
    On Error GoTo 0
    Set http = Nothing
Loop

If Not viteReady Then
    MsgBox "Vite dev server did not start within 60 seconds." & vbCrLf & _
           "Check that Node.js and npm are installed.", _
           vbExclamation, "VoiceForge"
    CleanupAll
    WScript.Quit 1
End If

' ── 6. Build Electron main process (hidden, wait for completion) ──
buildResult = objShell.Run("cmd /c cd /d """ & strDir & """ && npm run build:electron", 0, True)

If buildResult <> 0 Then
    MsgBox "Electron build failed (exit code " & buildResult & ")." & vbCrLf & _
           "Run StartVoiceForge-debug.bat to see the error output.", _
           vbExclamation, "VoiceForge"
    CleanupAll
    WScript.Quit 1
End If

' ── 7. Launch Electron (it starts the Python backend automatically) ──
'    This blocks until the user closes the Electron window.
objShell.Run "cmd /c cd /d """ & strDir & """ && npm run dev:electron", 0, True

' ── 8. Cleanup when Electron exits ──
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

    ' Kill Vite node processes
    Set procs = wmi.ExecQuery( _
        "SELECT * FROM Win32_Process WHERE " & _
        "(Name='node.exe' OR Name='cmd.exe') " & _
        "AND CommandLine LIKE '%dev:vite%'")
    For Each proc In procs
        proc.Terminate
    Next

    On Error GoTo 0
End Sub
