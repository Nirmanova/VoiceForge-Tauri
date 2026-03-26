import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProfileTab } from "./profile-tab";
import { PromptsTab } from "./prompts-tab";
import { ApiKeysTab } from "./api-keys-tab";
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
          <DialogDescription>Configure VoiceForge.</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="general" className="flex-1 overflow-hidden flex flex-col">
          <TabsList className="w-full justify-start flex-wrap h-auto gap-1">
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="providers">Providers</TabsTrigger>
            <TabsTrigger value="hotkeys">Hotkeys</TabsTrigger>
            <TabsTrigger value="prompts">Prompts</TabsTrigger>
            <TabsTrigger value="dictionary">Dictionary</TabsTrigger>
            <TabsTrigger value="snippets">Snippets</TabsTrigger>
            <TabsTrigger value="corrections">Corrections</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
            <TabsTrigger value="about">About</TabsTrigger>
          </TabsList>
          <div className="flex-1 overflow-y-auto mt-4">
            <TabsContent value="general"><ProfileTab /></TabsContent>
            <TabsContent value="providers"><ApiKeysTab /></TabsContent>
            <TabsContent value="hotkeys"><HotkeysTab /></TabsContent>
            <TabsContent value="prompts"><PromptsTab /></TabsContent>
            <TabsContent value="dictionary"><DictionaryTab /></TabsContent>
            <TabsContent value="snippets"><SnippetsTab /></TabsContent>
            <TabsContent value="corrections"><CorrectionsTab /></TabsContent>
            <TabsContent value="history">
              <HistoryTab onRegenerateFromHistory={onRegenerateFromHistory} />
            </TabsContent>
            <TabsContent value="about"><AboutTab /></TabsContent>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
