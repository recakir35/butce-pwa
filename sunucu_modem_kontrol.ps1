# C:\butce-pwa klasorunde calisan yerel sunucuya /modem-status ucu eklenmis tam surum
$port = 5699
$root = "C:\butce-pwa"
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$port/")
$listener.Start()
Write-Host "Sunucu calisiyor: http://localhost:$port/ (Durdurmak icin Ctrl+C)"

while ($listener.IsListening) {
    $context = $listener.GetContext()
    $request = $context.Request
    $response = $context.Response
    $path = $request.Url.AbsolutePath

    if ($path -eq "/modem-status") {
        $modemHost = $request.QueryString["host"]
        if ([string]::IsNullOrWhiteSpace($modemHost)) { $modemHost = "192.168.1.1" }
        $isOnline = Test-Connection -ComputerName $modemHost -Count 1 -Quiet -ErrorAction SilentlyContinue
        $json = "{`"host`":`"$modemHost`",`"online`":$($isOnline.ToString().ToLower()),`"checkedAt`":`"$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`"}"
        $buffer = [System.Text.Encoding]::UTF8.GetBytes($json)
        $response.ContentType = "application/json; charset=utf-8"
        $response.OutputStream.Write($buffer, 0, $buffer.Length)
        $response.Close()
        continue
    }

    if ($path -eq "/") { $path = "/index.html" }
    $filePath = Join-Path $root ($path.TrimStart('/') -replace '/', '\')

    if (Test-Path $filePath -PathType Leaf) {
        $ext = [System.IO.Path]::GetExtension($filePath).ToLower()
        $mime = switch ($ext) {
            ".html" { "text/html; charset=utf-8" }
            ".js"   { "application/javascript; charset=utf-8" }
            ".css"  { "text/css; charset=utf-8" }
            ".json" { "application/json; charset=utf-8" }
            ".png"  { "image/png" }
            ".svg"  { "image/svg+xml" }
            default { "application/octet-stream" }
        }
        $bytes = [System.IO.File]::ReadAllBytes($filePath)
        $response.ContentType = $mime
        $response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
        $response.StatusCode = 404
    }
    $response.Close()
}
