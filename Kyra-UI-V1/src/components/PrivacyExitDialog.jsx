import Dialog from "./Dialog.jsx";

/**
 * Exit / delete-data confirmation matching Figma "Property 1=Component 79" / "Component 80".
 */
export default function PrivacyExitDialog({ onKeep, onDelete }) {
  return (
    <Dialog
      title="Your privacy matters to us."
      actions={[
        { label: "Keep Info", onClick: onKeep },
        { label: "Delete my data", tone: "danger", onClick: onDelete },
      ]}
    >
      <p>
        Your analysis and personal data are handled securely. You can choose to keep your data or delete it whenever you
        wish.
      </p>
    </Dialog>
  );
}
