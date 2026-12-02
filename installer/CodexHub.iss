#ifndef AppVersion
  #error AppVersion is required
#endif
#ifndef Payload
  #error Payload is required
#endif

[Setup]
AppId={{9A87E7F5-9901-42AC-8B19-E9EB58888E35}
AppName=Codex Hub
AppVersion={#AppVersion}
AppPublisher=Unkredible
AppPublisherURL=https://github.com/unkredible/codex-hub
AppSupportURL=https://github.com/unkredible/codex-hub/issues
AppUpdatesURL=https://github.com/unkredible/codex-hub/releases
DefaultDirName={localappdata}\Programs\Codex Hub
DefaultGroupName=Codex Hub
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
UninstallDisplayIcon={app}\CodexHub.exe
SetupIconFile={#Payload}\desktop\runtime\icons\orange.ico
OutputBaseFilename=CodexHub-Setup-{#AppVersion}-windows-x64
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "italian"; MessagesFile: "compiler:Languages\Italian.isl"

[CustomMessages]
english.LaunchHub=Launch Codex Hub
italian.LaunchHub=Avvia Codex Hub

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Codex Hub"; Filename: "{app}\CodexHub.exe"; WorkingDir: "{app}"

[Run]
Filename: "{app}\CodexHub.exe"; Description: "{cm:LaunchHub}"; Flags: nowait postinstall skipifsilent
