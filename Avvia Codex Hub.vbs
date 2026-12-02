Option Explicit

Dim shell, files, folder, launcher, command, quote
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
folder = files.GetParentFolderName(WScript.ScriptFullName)
launcher = files.BuildPath(folder, "Avvia Codex Hub.cmd")
quote = Chr(34)
command = quote & shell.ExpandEnvironmentStrings("%ComSpec%") & quote & _
    " /d /c " & quote & quote & launcher & quote & quote
shell.Run command, 0, False
