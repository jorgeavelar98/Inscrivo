/** What an operator page shows without a valid operator_auth cookie. */
export default function Unauthorized() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <p className="text-gray-500 text-sm">Unauthorized</p>
    </div>
  )
}
