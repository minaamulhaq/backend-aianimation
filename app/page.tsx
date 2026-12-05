export default function BackendStatusPage() {
  return <main style={{ fontFamily: "system-ui", margin: "4rem auto", maxWidth: 640, padding: 24 }}>
    <h1>AI Vid backend</h1>
    <p>The API service is running. Health check: <a href="/api/health">/api/health</a></p>
  </main>;
}
