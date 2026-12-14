"""Export a local MPV selection; receive track choices as JSON on stdin."""
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid


def export(request):
    source = Path(request['path']).resolve(strict=True)
    start, finish = float(request['start']), float(request['finish'])
    if not all(map(math.isfinite, (start, finish))) or start < 0 or finish <= start:
        raise ValueError('Invalid clip time range')
    video = request.get('video')
    if not video or video.get('external'):
        raise ValueError('Select a video track in a local video file')
    output_dir = Path(request['output']).expanduser()
    output_dir.mkdir(parents=True, exist_ok=True)
    output = output_dir / (source.stem[:100] + '-clip-' + uuid.uuid4().hex[:12] + '.mp4')
    with tempfile.TemporaryDirectory(prefix='10ten-clip-') as temporary:
        work = Path(temporary)
        args = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-nostdin', '-n', '-i', str(source)]
        audio = request.get('audio')
        if audio and audio.get('external'):
            args += ['-i', str(Path(audio['external-filename']).resolve(strict=True))]
        args += ['-map', '0:' + str(video['ff-index'])]
        if audio:
            args += ['-map', ('1:a:0' if audio.get('external') else '0:' + str(audio['ff-index']))]
        subtitle = request.get('subtitle')
        filters = []
        if subtitle:
            if subtitle.get('codec') in ('hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle'):
                raise ValueError('Bitmap subtitles are not supported yet; select a text subtitle track')
            if subtitle.get('external'):
                subtitle_source = Path(subtitle['external-filename']).resolve(strict=True)
                index = 0
            else:
                subtitle_source = source
                probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 's',
                                        '-show_entries', 'stream=index', '-of', 'json', str(source)],
                                       check=True, capture_output=True, text=True)
                streams = json.loads(probe.stdout)['streams']
                index = [s['index'] for s in streams].index(subtitle['ff-index'])
            # A safe relative alias avoids FFmpeg filter escaping for arbitrary filenames.
            alias = 'subtitles' + subtitle_source.suffix
            (work / alias).symlink_to(subtitle_source)
            delay = float(request.get('sub_delay', 0))
            filters += [f'setpts=PTS-({delay})/TB', f'subtitles=filename={alias}:si={index}',
                        f'setpts=PTS+({delay})/TB']
        filters.append('pad=ceil(iw/2)*2:ceil(ih/2)*2')
        # Output seeking preserves the original subtitle timeline while trimming accurately.
        args += ['-vf', ','.join(filters), '-ss', str(start), '-t', str(finish - start),
                 '-sn', '-dn', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
                 '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', str(output)]
        result = subprocess.run(args, cwd=work, capture_output=True, text=True)
        if result.returncode:
            output.unlink(missing_ok=True)
            raise RuntimeError(result.stderr[-2000:])
    return output


if __name__ == '__main__':
    try:
        print(export(json.load(sys.stdin)))
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
