import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { useDesktopHostActions } from '@/hooks/useDesktopHostActions';

export function DesktopHostActions() {
  const { confirm, dialog } = useConfirmDialog();
  useDesktopHostActions(confirm);
  return dialog;
}
