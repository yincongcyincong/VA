param(
    [Parameter(Mandatory=$true)][string]$Python,
    [string]$Destination = ''
)
$ErrorActionPreference = 'Stop'
if (!$Destination) { $Destination = Join-Path $PSScriptRoot '../build/audio-tagging' }
$Destination = [IO.Path]::GetFullPath($Destination)
New-Item -ItemType Directory -Path $Destination -Force | Out-Null
& $Python -m pip install 'sherpa-onnx>=1.12,<2' numpy
if ($LASTEXITCODE -ne 0) { throw 'Unable to install music detection dependencies.' }
$name = 'sherpa-onnx-zipformer-small-audio-tagging-2024-04-15'
$archive = Join-Path $Destination 'audio-tagging.tar.bz2'
if (!(Test-Path (Join-Path $Destination 'model.int8.onnx')) -or !(Test-Path (Join-Path $Destination 'class_labels_indices.csv'))) {
    Invoke-WebRequest -Uri ('https://github.com/k2-fsa/sherpa-onnx/releases/download/audio-tagging-models/' + $name + '.tar.bz2') -OutFile $archive
    $extract = @'
import pathlib, shutil, sys, tarfile
folder = pathlib.Path(sys.argv[1])
with tarfile.open(folder / 'audio-tagging.tar.bz2') as archive:
    for name in ('model.int8.onnx', 'class_labels_indices.csv'):
        members = [m for m in archive.getmembers() if m.isfile() and pathlib.PurePosixPath(m.name).name == name]
        if len(members) != 1:
            raise ValueError('Missing or ambiguous file: ' + name)
        with archive.extractfile(members[0]) as source, open(folder / (name + '.part'), 'wb') as output:
            shutil.copyfileobj(source, output)
        (folder / (name + '.part')).replace(folder / name)
'@
    & $Python -c $extract $Destination
    if ($LASTEXITCODE -ne 0) { throw 'Unable to extract music model.' }
}
& $Python -I -u -X utf8 (Join-Path $PSScriptRoot '../native/windows-music.py') $Destination --check
if ($LASTEXITCODE -ne 0) { throw 'Music model validation failed.' }
Write-Output "Music detection ready: $Destination"
