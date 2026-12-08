# Packs the Thunderbird extension: integrations/thunderbird/atoll-mail.xpi
# (an .xpi is a zip with the manifest at its top).
$here = $PSScriptRoot
$zip = Join-Path $here 'atoll-mail.zip'
$xpi = Join-Path $here 'atoll-mail.xpi'
Remove-Item $zip, $xpi -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $here 'atoll-mail\*') -DestinationPath $zip
Move-Item $zip $xpi
Write-Host "Packed: $xpi"
