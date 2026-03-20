import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProfileTab } from "./profile-tab";
import { ApiKeysTab } from "./api-keys-tab";
import { ModesTab } from "./modes-tab";
import { DictionaryTab } from "./dictionary-tab";
import { SnippetsTab } from "./snippets-tab";
import { HotkeysTab } from "./hotkeys-tab";
import { HistoryTab } from "./history-tab";
import { CorrectionsTab } from "./corrections-tab";
import { AboutTab } from "./about-tab";
import type { HistoryEntry } from "@/types";

interface SettingsWindowProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRegenerateFromHistory?: (entry: HistoryEntry) => void;
}

export function SettingsWindow({ open, onOpenChange, onRegenerateFromHistory }: SettingsWindowProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Configure VoiceForge to your preferences.</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="profile" className="flex-1 overflow-hidden flex flex-col">
          <TabsList className="w-full justify-start flex-wrap h-auto gap-1">
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="modes">Modes</TabsTrigger>
            <TabsTrigger value="dictionary">Dictionary</TabsTrigger>
            <TabsTrigger value="snippets">Snippets</TabsTrigger>
            <TabsTrigger value="api-keys">API Keys</TabsTrigger>
            <TabsTrigger value="hotkeys">Hotkeys</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
            <TabsTrigger value="corrections">Corrections</TabsTrigger>
            <TabsTrigger value="about">About</TabsTrigger>
          </TabsList>
          <div className="flex-1 overflow-y-auto mt-4">
            <TabsContent value="profile"><ProfileTab /></TabsContent>
            <TabsContent value="modes"><ModesTab /></TabsContent>
            <TabsContent value="dictionary"><DictionaryTab /></TabsContent>
            <TabsContent value="snippets"><SnippetsTab /></TabsContent>
            <TabsContent value="api-keys"><ApiKeysTab /></TabsContent>
            <TabsContent value="hotkeys"><HotkeysTab /></TabsContent>
            <TabsContent value="history">
              <HistoryTab onRegenerateFromHistory={onRegenerateFromHistory} />
            </TabsContent>
            <TabsContent value="corrections"><CorrectionsTab /></TabsContent>
            <TabsContent value="about"><AboutTab /></TabsContent>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
